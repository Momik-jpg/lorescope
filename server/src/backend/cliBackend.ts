import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoreBackend } from "./backend.js";
import { checkPath, checkRef, BusyError, NotFoundError, TooLargeError } from "./backend.js";
import type { Branch, BranchComparison, ChangeKind, FileChange, RepoSummary, Revision, RevisionDetail, TreeEntry } from "../../../shared/types.js";
import { sortTree } from "../demo/demoBackend.js";

export interface RepoConfig {
  /** Name shown in the UI and used in URLs. */
  name: string;
  /** Lore URL, e.g. lore://lore.example.com:41337/my-game */
  url: string;
  description?: string;
}

/** One line of `lore --json` output. */
export interface LoreEvent {
  tagName: string;
  data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export class LoreCommandError extends Error {
  constructor(message: string, readonly code: number) {
    super(message);
  }
}

const ZERO = /^0+$/;
const FULL_SIG = /^[0-9a-f]{64}$/i;
/** Files above this size are refused instead of being read into memory. */
export const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024;

/** Parse JSON-lines output of the Lore CLI. Non-JSON lines are ignored. */
export function parseEvents(stdout: string): LoreEvent[] {
  const out: LoreEvent[] = [];
  for (const line of stdout.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try {
      const e = JSON.parse(t);
      if (e && typeof e.tagName === "string") out.push(e);
    } catch {
      /* partial line */
    }
  }
  return out;
}

/** Throw if the command's `complete` event reports a failure. */
export function checkComplete(events: LoreEvent[]) {
  const done = [...events].reverse().find((e) => e.tagName === "complete");
  if (!done) throw new LoreCommandError("lore exited without a result", -1);
  const status = Number(done.data?.status ?? 0);
  if (status !== 0) {
    const msg: string = done.data?.error?.message || `lore failed with status ${status}`;
    if (/not found|unknown (branch|revision)|does not exist|no such/i.test(msg)) throw new NotFoundError(msg);
    throw new LoreCommandError(msg, status);
  }
}

function action(a: string): ChangeKind {
  switch (a) {
    case "add":
    case "added":
      return "added";
    case "delete":
    case "deleted":
      return "deleted";
    case "move":
    case "moved":
      return "moved";
    default:
      return "modified";
  }
}

/**
 * Collect revisions from a stream where each revision event is followed by
 * `metadata` events (branch, timestamp, message, created-by...).
 */
export function collectRevisions(events: LoreEvent[], revisionTags: string[], branchName: (id: string) => string | null): Revision[] {
  const out: Revision[] = [];
  let current: Revision | null = null;
  for (const e of events) {
    if (revisionTags.includes(e.tagName)) {
      current = {
        id: e.data.revision,
        number: typeof e.data.revisionNumber === "number" ? e.data.revisionNumber : null,
        branch: null,
        message: "",
        author: "",
        timestamp: null,
        parents: (e.data.parent ?? []).filter((p: string) => !ZERO.test(p)),
      };
      out.push(current);
    } else if (e.tagName === "metadata" && current) {
      const key = e.data.key;
      const value = e.data.value?.data;
      if (key === "message") current.message = String(value ?? "");
      else if (key === "timestamp" && typeof value === "number") current.timestamp = new Date(value).toISOString();
      else if (key === "created-by" && !current.author) current.author = String(value ?? "");
      else if (key === "committed-by" && !current.author) current.author = String(value ?? "");
      else if (key === "branch") current.branch = branchName(String(value)) ?? String(value);
    }
  }
  for (const r of out) if (!r.author) r.author = "unknown";
  return out;
}

/** Build a directory index from `repository dump` node events. */
export function indexTree(events: LoreEvent[]): Map<string, TreeEntry[]> {
  const dirs = new Map<string, TreeEntry[]>([["", []]]);
  for (const e of events) {
    if (e.tagName !== "repositoryStateDumpNode") continue;
    const raw: string = e.data.name;
    const isDir = raw.endsWith("/");
    const path = isDir ? raw.slice(0, -1) : raw;
    const slash = path.lastIndexOf("/");
    const parent = slash >= 0 ? path.slice(0, slash) : "";
    const name = path.slice(slash + 1);
    if (!dirs.has(parent)) dirs.set(parent, []);
    if (isDir && !dirs.has(path)) dirs.set(path, []);
    dirs.get(parent)!.push({ name, path, type: isDir ? "dir" : "file", size: isDir ? null : Number(e.data.size ?? 0) });
  }
  for (const list of dirs.values()) sortTree(list);
  return dirs;
}

class Lru<V> {
  private map = new Map<string, { v: V; size: number }>();
  private total = 0;
  constructor(private readonly maxSize: number) {}
  get(k: string) {
    const hit = this.map.get(k);
    if (!hit) return undefined;
    this.map.delete(k);
    this.map.set(k, hit);
    return hit.v;
  }
  set(k: string, v: V, size = 1) {
    if (size > this.maxSize / 4) return;
    const old = this.map.get(k);
    if (old) this.total -= old.size;
    this.map.set(k, { v, size });
    this.total += size;
    for (const [key, val] of this.map) {
      if (this.total <= this.maxSize) break;
      this.map.delete(key);
      this.total -= val.size;
    }
  }
}

interface RepoState {
  config: RepoConfig;
  dir: string;
  defaultBranch: string;
  description: string;
  /** Lore commands on one instance run one at a time. */
  queue: Promise<unknown>;
  /** Commands waiting in or running from `queue`. */
  pending: number;
  branchNames: Map<string, string>;
  branchesAt: number;
  branchList?: { at: number; value: Promise<Branch[]> };
}

/**
 * Talks to Lore servers through the `lore` CLI. Each configured repository
 * gets a bare instance (no working files) under `workDir`; all reads go
 * through it with `--json`.
 */
export class CliBackend implements LoreBackend {
  readonly kind = "cli" as const;
  private repos = new Map<string, RepoState>();
  private trees = new Lru<Map<string, TreeEntry[]>>(200);
  private fileCache = new Lru<Buffer>(256 * 1024 * 1024);

  constructor(
    private readonly opts: { loreBin: string; workDir: string; repos: RepoConfig[]; timeoutMs?: number; branchCacheMs?: number; maxFileBytes?: number; maxQueue?: number },
  ) {}

  async init() {
    mkdirSync(this.opts.workDir, { recursive: true });
    for (const config of this.opts.repos) {
      if (!/^[\w.-]+$/.test(config.name)) throw new Error(`invalid repository name ${config.name}`);
      const dir = join(this.opts.workDir, config.name);
      if (!existsSync(join(dir, ".lore"))) {
        await this.exec(["repository", "clone", "--bare", config.url, dir], this.opts.workDir);
      }
      const state: RepoState = { config, dir, defaultBranch: "main", description: config.description ?? "", queue: Promise.resolve(), pending: 0, branchNames: new Map(), branchesAt: 0 };
      this.repos.set(config.name, state);
      const info = await this.run(state, ["repository", "info"]);
      const data = info.find((e) => e.tagName === "repositoryData")?.data;
      if (data?.defaultBranchName) state.defaultBranch = data.defaultBranchName;
      if (!config.description && data?.description) state.description = data.description;
    }
  }

  /** Run lore and return its events. Exposed for tests. */
  async exec(args: string[], cwd: string): Promise<LoreEvent[]> {
    const full = ["--json", "--no-pager", "--non-interactive", ...args];
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(this.opts.loreBin, full, { cwd, env: { ...process.env, NO_COLOR: "1" } });
      let out = "";
      let err = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), this.opts.timeoutMs ?? 120_000);
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(new Error(`could not run ${this.opts.loreBin}: ${e.message}`));
      });
      child.on("close", () => {
        clearTimeout(timer);
        // Errors are reported both as a `complete` event and on stderr.
        resolve(`${out}\n${err}`);
      });
    });
    const events = parseEvents(stdout);
    checkComplete(events);
    return events;
  }

  private run(state: RepoState, args: string[]): Promise<LoreEvent[]> {
    // Commands run one at a time with a long timeout, so an unbounded queue
    // lets a few clients stall a repository for everyone. Refuse instead.
    if (state.pending >= (this.opts.maxQueue ?? 64)) {
      return Promise.reject(new BusyError(`repository ${state.config.name} is busy, try again shortly`));
    }
    state.pending++;
    const next = state.queue.then(() => this.exec(args, state.dir)).finally(() => state.pending--);
    state.queue = next.catch(() => undefined);
    return next;
  }

  private state(repo: string): RepoState {
    const s = this.repos.get(repo);
    if (!s) throw new NotFoundError(`no repository ${repo}`);
    return s;
  }

  private summary(s: RepoState): RepoSummary {
    return { name: s.config.name, url: s.config.url, description: s.description, defaultBranch: s.defaultBranch };
  }

  async listRepos() {
    return [...this.repos.values()].map((s) => this.summary(s));
  }

  async getRepo(repo: string) {
    const s = this.repos.get(repo);
    return s ? this.summary(s) : null;
  }

  /**
   * Branch lists are asked for by almost every request (history, file
   * history, review pages), so share one `lore branch list` between requests
   * that arrive within a couple of seconds of each other.
   */
  async branches(repo: string): Promise<Branch[]> {
    const s = this.state(repo);
    const ttl = this.opts.branchCacheMs ?? 2000;
    if (s.branchList && Date.now() - s.branchList.at < ttl) return s.branchList.value;
    const at = Date.now();
    const value = this.listBranches(s);
    s.branchList = { at, value };
    value.catch(() => {
      if (s.branchList?.value === value) s.branchList = undefined;
    });
    return value;
  }

  private async listBranches(s: RepoState): Promise<Branch[]> {
    const events = await this.run(s, ["branch", "list", "--remote"]);
    const branches: Branch[] = [];
    for (const e of events) {
      if (e.tagName !== "branchListEntry" || e.data.archived) continue;
      s.branchNames.set(e.data.id, e.data.name);
      branches.push({ name: e.data.name, latest: ZERO.test(e.data.latest ?? "") ? null : e.data.latest, latestNumber: null });
    }
    s.branchesAt = Date.now();
    return branches.sort((a, b) => (a.name === s.defaultBranch ? -1 : b.name === s.defaultBranch ? 1 : a.name.localeCompare(b.name)));
  }

  private async branchNamer(s: RepoState) {
    if (Date.now() - s.branchesAt > 30_000) await this.branches(s.config.name);
    return (id: string) => s.branchNames.get(id) ?? null;
  }

  /**
   * The bare instance's local branch pointers only move on sync, so resolve
   * a branch's latest revision on the remote before walking history.
   */
  private async remoteLatest(s: RepoState, branch: string): Promise<string> {
    const b = (await this.branches(s.config.name)).find((x) => x.name === branch);
    if (!b) throw new NotFoundError(`no branch ${branch}`);
    if (!b.latest) throw new NotFoundError(`branch ${branch} has no revisions`);
    return b.latest;
  }

  async history(repo: string, opts: { branch?: string; revision?: string; limit: number }) {
    const s = this.state(repo);
    const args = ["revision", "history", String(opts.limit)];
    if (opts.revision !== undefined) checkRef(opts.revision);
    args.push("--revision", opts.revision ?? (await this.remoteLatest(s, checkRef(opts.branch ?? s.defaultBranch, "branch"))));
    const events = await this.run(s, args);
    return collectRevisions(events, ["revisionHistoryEntry"], await this.branchNamer(s));
  }

  async revision(repo: string, revision: string): Promise<RevisionDetail> {
    const s = this.state(repo);
    const events = await this.run(s, ["revision", "info", checkRef(revision), "--delta"]);
    const [rev] = collectRevisions(events, ["revisionInfo"], await this.branchNamer(s));
    if (!rev) throw new NotFoundError(`no revision ${revision}`);
    const changes: FileChange[] = events
      .filter((e) => e.tagName === "revisionInfoDelta" && e.data.flagFile)
      .map((e) => ({ path: e.data.path, kind: action(e.data.action), ...(e.data.fromPath ? { oldPath: e.data.fromPath } : {}) }));
    return { revision: rev, changes: changes.sort((a, b) => a.path.localeCompare(b.path)) };
  }

  private async treeIndex(s: RepoState, revision: string) {
    const key = `${s.config.name}:${revision}`;
    if (FULL_SIG.test(revision)) {
      const hit = this.trees.get(key);
      if (hit) return hit;
    }
    const events = await this.run(s, ["repository", "dump", "--revision", checkRef(revision)]);
    const index = indexTree(events);
    const sig = events.find((e) => e.tagName === "repositoryDumpBegin")?.data?.revision;
    if (sig) this.trees.set(`${s.config.name}:${sig}`, index);
    return index;
  }

  async tree(repo: string, revision: string, path: string): Promise<TreeEntry[]> {
    const s = this.state(repo);
    const index = await this.treeIndex(s, revision);
    const entries = index.get(path.replace(/\/+$/, ""));
    if (!entries) throw new NotFoundError(`no directory ${path}`);
    return entries;
  }

  async files(repo: string, revision: string): Promise<string[]> {
    const index = await this.treeIndex(this.state(repo), revision);
    const out: string[] = [];
    for (const entries of index.values()) for (const e of entries) if (e.type === "file") out.push(e.path);
    return out.sort();
  }

  async readFile(repo: string, revision: string, path: string): Promise<Buffer | null> {
    const s = this.state(repo);
    checkRef(revision);
    checkPath(path);
    const key = `${s.config.name}:${revision}:${path}`;
    if (FULL_SIG.test(revision)) {
      const hit = this.fileCache.get(key);
      if (hit) return hit;
    }
    const dir = await mkdtemp(join(tmpdir(), "lorescope-"));
    const out = join(dir, "file");
    try {
      await this.run(s, ["file", "write", "--revision", revision, "--path", path, "--output", out]);
      const max = this.opts.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
      const { size } = await stat(out);
      if (size > max) throw new TooLargeError(`${path} is ${size} bytes; Lorescope reads files up to ${max} bytes`);
      const data = await readFile(out);
      if (FULL_SIG.test(revision)) this.fileCache.set(key, data, data.length);
      return data;
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async diff(repo: string, from: string, to: string): Promise<FileChange[]> {
    const s = this.state(repo);
    const events = await this.run(s, ["revision", "diff", checkRef(from), "--target", checkRef(to)]);
    return events
      .filter((e) => e.tagName === "revisionDiffFile" && (e.data.oldIsFile || e.data.newIsFile))
      .map((e) => ({ path: e.data.path, kind: action(e.data.action), ...(e.data.fromPath ? { oldPath: e.data.fromPath } : {}) }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  async compareBranches(repo: string, source: string, target: string): Promise<BranchComparison> {
    const s = this.state(repo);
    const events = await this.run(s, ["branch", "diff", checkRef(target, "branch"), "--source", checkRef(source, "branch")]);
    const begin = events.find((e) => e.tagName === "branchDiffBegin")?.data;
    if (!begin) throw new Error("lore branch diff returned no result");
    const changes: FileChange[] = events
      .filter((e) => e.tagName === "branchDiffChange" && !String(e.data.change?.path ?? "").endsWith("/"))
      .map((e) => ({
        path: e.data.change.path,
        kind: action(e.data.change.action),
        ...(e.data.change.fromPath ? { oldPath: e.data.change.fromPath } : {}),
      }));
    // Directory entries carry no file data; keep only paths that exist as files on one side.
    const files = await this.filterFiles(s, begin.baseRevision, begin.sourceRevision, changes);
    return { base: begin.baseRevision, head: begin.sourceRevision, changes: files.sort((a, b) => a.path.localeCompare(b.path)) };
  }

  private async filterFiles(s: RepoState, base: string, head: string, changes: FileChange[]) {
    const [a, b] = await Promise.all([this.treeIndex(s, base), this.treeIndex(s, head)]);
    return changes.filter((c) => !a.has(c.path) && !b.has(c.path));
  }

  async fileHistory(repo: string, path: string, opts: { branch?: string; limit: number }) {
    const s = this.state(repo);
    const args = ["file", "history", checkPath(path), String(opts.limit)];
    args.push("--revision", await this.remoteLatest(s, checkRef(opts.branch ?? s.defaultBranch, "branch")));
    const events = await this.run(s, args);
    return collectRevisions(events, ["fileHistory"], await this.branchNamer(s));
  }
}

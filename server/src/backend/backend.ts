import type {
  Branch,
  BranchComparison,
  FileChange,
  RepoSummary,
  Revision,
  RevisionDetail,
  TreeEntry,
} from "../../../shared/types.js";

/**
 * Everything Lorescope needs from a Lore server. The CLI backend talks to a
 * real server through the `lore` command line; the demo backend serves a
 * built-in sample repository so the UI can be tried without one.
 *
 * Revision arguments accept anything Lore accepts: a full signature,
 * `branch@LATEST`, `branch@<number>`.
 */
export interface LoreBackend {
  readonly kind: "cli" | "demo";
  listRepos(): Promise<RepoSummary[]>;
  getRepo(repo: string): Promise<RepoSummary | null>;
  branches(repo: string): Promise<Branch[]>;
  history(repo: string, opts: { branch?: string; revision?: string; limit: number }): Promise<Revision[]>;
  revision(repo: string, revision: string): Promise<RevisionDetail>;
  tree(repo: string, revision: string, path: string): Promise<TreeEntry[]>;
  /** Every file path at a revision, sorted. */
  files(repo: string, revision: string): Promise<string[]>;
  /** File content at a revision, or null if the file does not exist there. */
  readFile(repo: string, revision: string, path: string): Promise<Buffer | null>;
  /** Changes from one revision to another. */
  diff(repo: string, from: string, to: string): Promise<FileChange[]>;
  /** What merging `source` into `target` would bring in. */
  compareBranches(repo: string, source: string, target: string): Promise<BranchComparison>;
  fileHistory(repo: string, path: string, opts: { branch?: string; limit: number }): Promise<Revision[]>;
}

export class NotFoundError extends Error {
  readonly statusCode = 404;
}

/** Too much work is already waiting; the client should retry later. */
export class BusyError extends Error {
  readonly statusCode = 503;
}

export class BadRequestError extends Error {
  readonly statusCode = 400;
}

export class TooLargeError extends Error {
  readonly statusCode = 413;
}

/**
 * Branch names and revision specs as Lore writes them: full signatures,
 * `main`, `feature/dash`, `main@LATEST`, `main@12`. They end up as arguments
 * of the `lore` CLI, so anything that could be read as an option (a leading
 * "-") or that contains unexpected characters is refused.
 */
const REF = /^(?!-)[\p{L}\p{N}_@.\/~^+-]{1,256}$/u;

export function checkRef(value: string, what = "revision"): string {
  if (!REF.test(value)) throw new BadRequestError(`bad ${what} ${JSON.stringify(value.slice(0, 80))}`);
  return value;
}

/** Repository paths are passed to the CLI too; a leading "-" could be read as an option. */
export function checkPath(value: string): string {
  if (value.startsWith("-") || value.includes("\0") || value.length > 4096) throw new BadRequestError("bad path");
  return value;
}

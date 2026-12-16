import { describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliBackend } from "../server/src/backend/cliBackend.js";

const OK = '{"tagName":"complete","data":{"status":0,"error":{"errorCode":0,"message":"","traceLocations":[]}}}';

/** A stand-in for the lore binary that records each call and answers like lore 0.15. */
function fakeLore(dir: string) {
  const log = join(dir, "calls.log");
  const bin = join(dir, "lore");
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--json") && a !== "--no-pager" && a !== "--non-interactive");
fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
const out = [];
if (args[0] === "repository" && args[1] === "clone") fs.mkdirSync(require("node:path").join(args.at(-1), ".lore"), { recursive: true });
if (args[0] === "repository" && args[1] === "info") out.push(JSON.stringify({ tagName: "repositoryData", data: { defaultBranchName: "main", description: "test repo" } }));
if (args[0] === "branch" && args[1] === "list") {
  out.push(JSON.stringify({ tagName: "branchListEntry", data: { id: "b1", name: "main", latest: "${"a".repeat(64)}" } }));
  out.push(JSON.stringify({ tagName: "branchListEntry", data: { id: "b2", name: "feature", latest: "${"b".repeat(64)}" } }));
}
if (args[0] === "file" && args[1] === "write") fs.writeFileSync(args[args.indexOf("--output") + 1], Buffer.alloc(args.some((a) => a.endsWith("Big.bin")) ? 4096 : 16));
out.push(${JSON.stringify(OK)});
setTimeout(() => process.stdout.write(out.join("\\n") + "\\n"), 30);
`,
  );
  chmodSync(bin, 0o755);
  return { bin, calls: () => readFileSync(log, "utf8").trim().split("\n") };
}

describe.skipIf(process.platform === "win32")("CLI backend", () => {
  it("clones once, reads repository info and shares concurrent branch lists", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lorescope-cli-"));
    const lore = fakeLore(dir);
    const backend = new CliBackend({ loreBin: lore.bin, workDir: join(dir, "work"), repos: [{ name: "game", url: "lore://h:41337/game" }], branchCacheMs: 5000 });
    await backend.init();
    expect(await backend.getRepo("game")).toMatchObject({ defaultBranch: "main", description: "test repo" });

    const [a, b, c] = await Promise.all([backend.branches("game"), backend.branches("game"), backend.branches("game")]);
    expect(a.map((x) => x.name)).toEqual(["main", "feature"]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(lore.calls().filter((l) => l.startsWith("branch list")).length).toBe(1);
    expect(lore.calls()[0]).toMatch(/^repository clone --bare lore:\/\/h:41337\/game /);

    // A second backend on the same work directory reuses the instance.
    const again = new CliBackend({ loreBin: lore.bin, workDir: join(dir, "work"), repos: [{ name: "game", url: "lore://h:41337/game" }] });
    await again.init();
    expect(lore.calls().filter((l) => l.startsWith("repository clone")).length).toBe(1);
  });

  it("never passes option-like revisions or paths to lore and refuses oversized files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lorescope-cli-"));
    const lore = fakeLore(dir);
    const backend = new CliBackend({ loreBin: lore.bin, workDir: join(dir, "work"), repos: [{ name: "game", url: "lore://h:41337/game" }], maxFileBytes: 1024 });
    await backend.init();
    const before = lore.calls().length;
    await expect(backend.revision("game", "--help")).rejects.toMatchObject({ statusCode: 400 });
    await expect(backend.readFile("game", "main@LATEST", "--output=/tmp/x")).rejects.toMatchObject({ statusCode: 400 });
    await expect(backend.readFile("game", "-r", "a.txt")).rejects.toMatchObject({ statusCode: 400 });
    await expect(backend.compareBranches("game", "--source", "main")).rejects.toMatchObject({ statusCode: 400 });
    await expect(backend.diff("game", "main@LATEST", "-x")).rejects.toMatchObject({ statusCode: 400 });
    await expect(backend.fileHistory("game", "-x", { limit: 5 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(backend.history("game", { branch: "--all", limit: 5 })).rejects.toMatchObject({ statusCode: 400 });
    expect(lore.calls().length).toBe(before);

    expect((await backend.readFile("game", "main@LATEST", "Content/Small.bin"))?.length).toBe(16);
    await expect(backend.readFile("game", "main@LATEST", "Content/Big.bin")).rejects.toMatchObject({ statusCode: 413 });
  });
  it("refuses new lore commands with 503 once a repository's queue is full", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lorescope-cli-"));
    const lore = fakeLore(dir);
    const backend = new CliBackend({ loreBin: lore.bin, workDir: join(dir, "work"), repos: [{ name: "game", url: "lore://h:41337/game" }], maxQueue: 2 });
    await backend.init();
    const first = backend.revision("game", "main@1");
    const second = backend.revision("game", "main@2");
    await expect(backend.revision("game", "main@3")).rejects.toMatchObject({ statusCode: 503 });
    await Promise.allSettled([first, second]);
    // Once the queue drains, commands are accepted again.
    const after = await backend.revision("game", "main@4").then(() => 200, (e: { statusCode?: number }) => e.statusCode);
    expect(after).not.toBe(503);
  });
});

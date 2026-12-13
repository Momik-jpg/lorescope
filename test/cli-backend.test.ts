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
});

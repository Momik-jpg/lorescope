/**
 * Push the built-in demo project into a real Lore server, so Lorescope can be
 * tried against Lore end to end:
 *
 *   npx tsx scripts/seed-lore.ts lore://127.0.0.1:41337/arena-shooter
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DemoBackend } from "../server/src/demo/demoBackend.js";

const url = process.argv[2];
if (!url) {
  console.error("usage: seed-lore.ts <lore-url>");
  process.exit(2);
}
const lore = process.env.LORE_BIN ?? "lore";
const dir = mkdtempSync(join(tmpdir(), "lorescope-seed-"));

function sh(args: string[]) {
  const r = spawnSync(lore, args, { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr);
    throw new Error(`lore ${args.join(" ")} failed`);
  }
  return r.stdout;
}

const demo = new DemoBackend();
const REPO = "arena-shooter";

async function revisionsOf(branch: string) {
  return (await demo.history(REPO, { branch, limit: 100 })).reverse().filter((r) => r.branch === branch);
}

async function replay(revs: Awaited<ReturnType<typeof revisionsOf>>) {
  for (const rev of revs) {
    const { changes } = await demo.revision(REPO, rev.id);
    for (const c of changes) {
      const target = join(dir, c.path);
      if (c.kind === "deleted") rmSync(target, { force: true });
      else {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, (await demo.readFile(REPO, rev.id, c.path))!);
      }
    }
    sh(["stage", ...changes.map((c) => c.path)]);
    sh(["commit", rev.message, "--identity", `${rev.author}@example.com`]);
    sh(["push"]);
    console.log(`${rev.branch}: ${rev.message}`);
  }
}

sh(["repository", "create", url, "--identity", "maya@example.com", "--description", "Lorescope demo project: Blueprints, textures and meshes"]);
// hero-dash forks from main's second revision; main's third comes after.
const main = await revisionsOf("main");
await replay(main.slice(0, 2));
sh(["branch", "create", "hero-dash"]);
await replay(await revisionsOf("hero-dash"));
sh(["branch", "switch", "main"]);
await replay(main.slice(2));
console.log(`Seeded ${url}`);
rmSync(dir, { recursive: true, force: true });

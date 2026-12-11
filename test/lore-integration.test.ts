/**
 * End-to-end test against a real Lore server. Runs only when
 * LORESCOPE_TEST_LORE_URL points at a repository seeded with
 * `npx tsx scripts/seed-lore.ts <url>` and `lore` is on PATH (or LORE_BIN).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CliBackend } from "../server/src/backend/cliBackend.js";

const url = process.env.LORESCOPE_TEST_LORE_URL;

describe.skipIf(!url)("CliBackend against a real Lore server", () => {
  it("reads the seeded demo project", async () => {
    const backend = new CliBackend({ loreBin: process.env.LORE_BIN ?? "lore", workDir: mkdtempSync(join(tmpdir(), "ls-it-")), repos: [{ name: "arena", url: url! }] });
    await backend.init();
    const branches = (await backend.branches("arena")).map((b) => b.name);
    expect(branches).toEqual(expect.arrayContaining(["main", "hero-dash"]));
    const hist = await backend.history("arena", { branch: "hero-dash", limit: 10 });
    expect(hist.some((r) => r.message.startsWith("Hero: dash ability"))).toBe(true);
    const tree = await backend.tree("arena", "main@LATEST", "Content");
    expect(tree.map((e) => e.name)).toEqual(["Blueprints", "Meshes", "Textures"]);
    const png = await backend.readFile("arena", "main@LATEST", "Content/Textures/T_Crate_D.png");
    expect(png?.subarray(1, 4).toString()).toBe("PNG");
    expect(await backend.readFile("arena", "main@LATEST", "missing.txt")).toBeNull();
    const cmp = await backend.compareBranches("arena", "hero-dash", "main");
    expect(cmp.changes.map((c) => c.path)).toContain("Content/Blueprints/BP_Hero.uasset");
  }, 120_000);
});

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { ReviewStore } from "./reviews.js";
import { DemoBackend } from "./demo/demoBackend.js";
import { CliBackend, type RepoConfig } from "./backend/cliBackend.js";
import type { LoreBackend } from "./backend/backend.js";

interface Config {
  host: string;
  port: number;
  dataDir: string;
  demo: boolean;
  loreBin: string;
  authHeader?: string;
  repos: RepoConfig[];
}

function loadConfig(): Config {
  const file = process.env.LORESCOPE_CONFIG ?? "lorescope.json";
  const fromFile: Partial<Config> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const env = process.env;
  const repos = fromFile.repos ?? [];
  // LORESCOPE_REPOS="name=lore://host:41337/repo,other=..." for container setups.
  if (env.LORESCOPE_REPOS) {
    for (const pair of env.LORESCOPE_REPOS.split(",")) {
      const [name, url] = pair.split("=");
      if (name && url) repos.push({ name: name.trim(), url: url.trim() });
    }
  }
  const demo = process.argv.includes("--demo") ? true : env.LORESCOPE_DEMO ? env.LORESCOPE_DEMO !== "0" : fromFile.demo ?? repos.length === 0;
  return {
    host: env.HOST ?? fromFile.host ?? "127.0.0.1",
    port: Number(env.PORT ?? fromFile.port ?? 3000),
    dataDir: resolve(env.LORESCOPE_DATA ?? fromFile.dataDir ?? "data"),
    demo,
    loreBin: env.LORE_BIN ?? fromFile.loreBin ?? "lore",
    authHeader: env.LORESCOPE_AUTH_HEADER ?? fromFile.authHeader,
    repos,
  };
}

/** Give the demo a review with a conversation, so there is something to open right away. */
function seedDemoReview(reviews: ReviewStore) {
  const repo = "arena-shooter";
  if (reviews.list(repo, "all").length > 0) return;
  const r = reviews.create({
    repo,
    title: "Hero dash ability",
    description: "Adds a dash with a Niagara trail, repaints the crate and makes it 20% bigger.\nPlease check the crate stripe and the new Blueprint functions.",
    sourceBranch: "hero-dash",
    targetBranch: "main",
    author: "lena",
  });
  reviews.addComment(r.id, { author: "maya", body: "The warning stripe reads too bright next to the wood. Can we tone it down?", path: "Content/Textures/T_Crate_D.png", anchor: "0.3,0.5" });
  reviews.addComment(r.id, { author: "jonas", body: "Where is DashStrength declared? I only see it used here.", path: "Source/Arena/HeroCharacter.cpp", anchor: "L13" });
  reviews.addComment(r.id, { author: "maya", body: "The Blueprint diff makes this easy to check: Dash and ResetDash are new, EventGraph grew from 11 to 21 nodes." });
}

async function main() {
  const config = loadConfig();
  let backend: LoreBackend;
  if (config.demo) {
    backend = new DemoBackend();
  } else {
    const cli = new CliBackend({ loreBin: config.loreBin, workDir: resolve(config.dataDir, "instances"), repos: config.repos });
    await cli.init();
    backend = cli;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const webRoot = [resolve(here, "../../../web"), resolve(here, "../../dist/web")].find((p) =>
    existsSync(resolve(p, "index.html")),
  );
  const reviews = new ReviewStore(resolve(config.dataDir, config.demo ? "demo.db" : "lorescope.db"));
  if (config.demo) seedDemoReview(reviews);
  const app = buildApp({
    backend,
    reviews,
    webRoot,
    authHeader: config.authHeader,
    logger: true,
  });
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`Lorescope ${config.demo ? "(demo mode) " : ""}on http://${config.host}:${config.port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

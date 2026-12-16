import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { ReviewStore } from "./reviews.js";
import { DemoBackend } from "./demo/demoBackend.js";
import { CliBackend } from "./backend/cliBackend.js";
import { ConfigError, loadConfig } from "./config.js";
import { Webhooks } from "./webhooks.js";
import type { LoreBackend } from "./backend/backend.js";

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
  const { config, warnings } = loadConfig();
  for (const w of warnings) console.warn(`warning: ${w}`);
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
    allowedHosts: config.allowedHosts,
    logger: true,
    webhooks: new Webhooks(config.webhooks, {
      publicUrl: config.publicUrl,
      onError: (url, err) => app.log.warn(`webhook ${new URL(url).host} failed: ${err.message}`),
    }),
  });
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`Lorescope ${config.demo ? "(demo mode) " : ""}on http://${config.host}:${config.port}`);
  if (config.webhooks.length) app.log.info(`sending review events to ${config.webhooks.length} webhook(s)`);

  // Docker and systemd stop services with SIGTERM: finish open requests, then close the database.
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    app.log.info(`${signal} received, shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    try {
      await app.close();
      reviews.close();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
}

main().catch((err) => {
  if (err instanceof ConfigError) {
    console.error(`Configuration problem: ${err.message}`);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
});

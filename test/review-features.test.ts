import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../server/src/app.js";
import { DemoBackend } from "../server/src/demo/demoBackend.js";
import { ReviewStore } from "../server/src/reviews.js";
import { buildPayload, Webhooks, type WebhookPayload } from "../server/src/webhooks.js";
import { ConfigError, loadConfig } from "../server/src/config.js";

const sent: Array<{ url: string; body: WebhookPayload }> = [];
const fakeFetch = (async (url: string, init: RequestInit) => {
  sent.push({ url, body: JSON.parse(String(init.body)) });
  return new Response(null, { status: 204 });
}) as unknown as typeof fetch;

const webhooks = new Webhooks([{ url: "https://chat.example.com/hook" }, { url: "https://ci.example.com/hook", events: ["review.merged"] }], {
  publicUrl: "https://lorescope.example.com/",
  fetch: fakeFetch,
});
const app = buildApp({ backend: new DemoBackend(), reviews: new ReviewStore(":memory:"), webhooks });
const R = "/api/repos/arena-shooter";
const as = (user: string) => ({ "x-lorescope-user": user });
const flush = () => new Promise((r) => setTimeout(r, 10));

beforeAll(() => app.ready());
afterAll(() => app.close());

async function openReview(title = "Dash") {
  const res = await app.inject({ method: "POST", url: `${R}/reviews`, headers: as("lena"), payload: { title, sourceBranch: "hero-dash", targetBranch: "main" } });
  expect(res.statusCode).toBe(201);
  return res.json().id as number;
}

describe("comments", () => {
  it("can be edited and deleted by their author only, and resolved by anyone", async () => {
    const id = await openReview();
    const c = (await app.inject({ method: "POST", url: `${R}/reviews/${id}/comments`, headers: as("maya"), payload: { body: "Too bright", path: "Content/Textures/T_Crate_D.png", head: "abc123" } })).json();
    expect(c.head).toBe("abc123");
    expect(c.resolved).toBe(false);

    const url = `${R}/reviews/${id}/comments/${c.id}`;
    expect((await app.inject({ method: "PATCH", url, headers: as("jonas"), payload: { body: "hijack" } })).statusCode).toBe(403);
    const edited = (await app.inject({ method: "PATCH", url, headers: as("maya"), payload: { body: "**Much** too bright" } })).json();
    expect(edited.body).toBe("**Much** too bright");
    expect(edited.editedAt).toBeTruthy();

    const resolved = (await app.inject({ method: "PATCH", url, headers: as("jonas"), payload: { resolved: true } })).json();
    expect(resolved.resolved).toBe(true);

    expect((await app.inject({ method: "DELETE", url, headers: as("jonas") })).statusCode).toBe(403);
    expect((await app.inject({ method: "DELETE", url, headers: as("maya") })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url, headers: as("maya") })).statusCode).toBe(404);
    expect((await app.inject(`${R}/reviews/${id}`)).json().comments).toEqual([]);
  });

  it("rejects empty, oversized and badly anchored comments", async () => {
    const id = await openReview();
    const post = (payload: object) => app.inject({ method: "POST", url: `${R}/reviews/${id}/comments`, headers: as("maya"), payload });
    expect((await post({ body: "   " })).statusCode).toBe(400);
    expect((await post({ body: "x".repeat(20_001) })).statusCode).toBe(400);
    expect((await post({ body: "x", anchor: "L1;drop" })).statusCode).toBe(400);
    // An unusable head is dropped instead of stored.
    expect((await post({ body: "ok", head: "<script>" })).json().head).toBeNull();
  });
});

describe("review lifecycle", () => {
  it("keeps a timeline and remembers verdicts across close and reopen", async () => {
    const id = await openReview();
    await app.inject({ method: "POST", url: `${R}/reviews/${id}/verdict`, headers: as("maya"), payload: { verdict: "approve", head: "rev1" } });
    await app.inject({ method: "POST", url: `${R}/reviews/${id}/status`, headers: as("lena"), payload: { status: "closed" } });
    const reopened = (await app.inject({ method: "POST", url: `${R}/reviews/${id}/status`, headers: as("lena"), payload: { status: "open" } })).json();
    expect(reopened.status).toBe("approved");

    const detail = (await app.inject(`${R}/reviews/${id}`)).json();
    expect(detail.events.map((e: { author: string; kind: string }) => `${e.author}:${e.kind}`)).toEqual([
      "lena:opened",
      "maya:approved",
      "lena:closed",
      "lena:reopened",
    ]);
    expect(detail.verdicts[0].head).toBe("rev1");
  });

  it("lets only the author edit title and description", async () => {
    const id = await openReview();
    const url = `${R}/reviews/${id}`;
    expect((await app.inject({ method: "PATCH", url, headers: as("maya"), payload: { title: "mine now" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PATCH", url, headers: as("lena"), payload: { title: " " } })).statusCode).toBe(400);
    const r = (await app.inject({ method: "PATCH", url, headers: as("lena"), payload: { title: "Dash v2", description: "Now with a cooldown" } })).json();
    expect([r.title, r.description]).toEqual(["Dash v2", "Now with a cooldown"]);
  });

  it("404s on review ids that are not numbers", async () => {
    expect((await app.inject(`${R}/reviews/abc`)).statusCode).toBe(404);
    expect((await app.inject(`${R}/reviews/1e999`)).statusCode).toBe(404);
  });
});

describe("webhooks", () => {
  it("posts review events to every matching hook", async () => {
    sent.length = 0;
    const id = await openReview("Webhook test");
    await app.inject({ method: "POST", url: `${R}/reviews/${id}/comments`, headers: as("maya"), payload: { body: "Looks good", path: "Source/Arena/HeroCharacter.cpp" } });
    await app.inject({ method: "POST", url: `${R}/reviews/${id}/status`, headers: as("lena"), payload: { status: "merged" } });
    await flush();
    expect(sent.map((s) => `${new URL(s.url).host} ${s.body.event}`)).toEqual([
      "chat.example.com review.opened",
      "chat.example.com review.comment",
      "chat.example.com review.merged",
      "ci.example.com review.merged",
    ]);
    const comment = sent[1]!.body;
    expect(comment.url).toBe(`https://lorescope.example.com/#/arena-shooter/reviews/${id}`);
    expect(comment.text).toContain("maya commented on review");
    expect(comment.text).toContain("on Source/Arena/HeroCharacter.cpp: Looks good");
    expect(comment.content).toBe(comment.text);
  });

  it("never fails a request when a hook is down", async () => {
    const errors: string[] = [];
    const broken = new Webhooks([{ url: "https://down.example.com" }], {
      fetch: (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch,
      onError: (_u, e) => errors.push(e.message),
    });
    const review = { id: 1, repo: "r", title: "t", description: "", sourceBranch: "a", targetBranch: "b", author: "x", status: "open" as const, createdAt: "", updatedAt: "" };
    await broken.send("review.opened", "x", review);
    expect(errors).toEqual(["ECONNREFUSED"]);
    expect(buildPayload("review.opened", "x", review).url).toBeNull();
  });
});

describe("server basics", () => {
  it("answers health checks and sets safety headers", async () => {
    const res = await app.inject("/healthz");
    expect(res.json().ok).toBe(true);
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("caches file content forever only for full revision signatures", async () => {
    const latest = await app.inject(`${R}/raw?rev=main@LATEST&path=README.md`);
    expect(latest.headers["cache-control"]).toContain("max-age=30");
    const hist = (await app.inject(`${R}/history?branch=main`)).json();
    const pinned = await app.inject(`${R}/raw?rev=${hist[0].id}&path=README.md`);
    if (/^[0-9a-f]{64}$/i.test(hist[0].id)) expect(pinned.headers["cache-control"]).toContain("immutable");
  });
});

describe("database upgrade", () => {
  it("adds new columns to a 0.2.0 database and keeps its data", () => {
    const file = join(mkdtempSync(join(tmpdir(), "lorescope-db-")), "old.db");
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, repo TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        source_branch TEXT NOT NULL, target_branch TEXT NOT NULL, author TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE comments (id INTEGER PRIMARY KEY AUTOINCREMENT, review_id INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, path TEXT, anchor TEXT, created_at TEXT NOT NULL);
      CREATE TABLE verdicts (review_id INTEGER NOT NULL, author TEXT NOT NULL, verdict TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (review_id, author));
      INSERT INTO reviews VALUES (1, 'g', 'Old', '', 'a', 'main', 'lena', 'approved', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      INSERT INTO comments VALUES (1, 1, 'maya', 'old comment', NULL, NULL, '2026-12-01T00:00:00Z');
      INSERT INTO verdicts VALUES (1, 'maya', 'approve', '2026-12-01T00:00:00Z');
    `);
    db.close();
    const store = new ReviewStore(file);
    expect(store.comments(1)[0]).toMatchObject({ body: "old comment", head: null, resolved: false, editedAt: null });
    expect(store.verdicts(1)[0]).toMatchObject({ verdict: "approve", head: null });
    expect(store.events(1)).toEqual([]);
    store.close();
  });
});

describe("configuration", () => {
  const dir = mkdtempSync(join(tmpdir(), "lorescope-cfg-"));
  const withFile = (content: string, env: NodeJS.ProcessEnv = {}) => {
    const file = join(dir, `c${Math.random()}.json`);
    writeFileSync(file, content);
    return loadConfig({ LORESCOPE_CONFIG: file, ...env }, []);
  };

  it("reads repositories and webhooks from file and environment", () => {
    const { config, warnings } = withFile(
      JSON.stringify({ repos: [{ name: "game", url: "lore://h:41337/game" }], webhooks: ["https://hooks.example.com/a"], colour: "red" }),
      { LORESCOPE_REPOS: "tools=lore://h:41337/tools", PORT: "8080" },
    );
    expect(config.repos.map((r) => r.name)).toEqual(["game", "tools"]);
    expect(config.webhooks).toEqual([{ url: "https://hooks.example.com/a" }]);
    expect(config.port).toBe(8080);
    expect(config.demo).toBe(false);
    expect(warnings).toEqual([expect.stringContaining('unknown setting "colour"')]);
  });

  it("explains what is wrong", () => {
    expect(() => withFile("{ nope")).toThrow(ConfigError);
    expect(() => withFile(JSON.stringify({ repos: [{ name: "my game", url: "lore://h/x" }] }))).toThrow(/may only use letters/);
    expect(() => withFile(JSON.stringify({ repos: [{ name: "g", url: "h:41337/g" }] }))).toThrow(/should look like lore:\/\//);
    expect(() => withFile(JSON.stringify({ repos: [{ name: "g", url: "lore://a/g" }, { name: "g", url: "lore://b/g" }] }))).toThrow(/used twice/);
    expect(() => withFile("{}", { PORT: "http" })).toThrow(/port must be/);
    expect(() => withFile(JSON.stringify({ webhooks: [{ url: "ftp://x" }] }))).toThrow(/http\(s\) url/);
    expect(() => withFile(JSON.stringify({ webhooks: [{ url: "https://x", events: ["review.exploded"] }] }))).toThrow(/unknown event/);
    expect(() => loadConfig({ LORESCOPE_CONFIG: join(dir, "missing.json") }, [])).toThrow(/does not exist/);
  });

  it("collects allowed host names, including the host of publicUrl", () => {
    const { config } = withFile(JSON.stringify({ allowedHosts: ["LoreScope.lan"], publicUrl: "https://lorescope.example.com/x" }), { LORESCOPE_ALLOWED_HOSTS: "buildbox, lorescope.lan" });
    expect(config.allowedHosts).toEqual(["buildbox", "lorescope.lan", "lorescope.example.com"]);
    expect(withFile(JSON.stringify({ allowedHosts: ["lorescope.lan"] })).config.allowedHosts).toEqual(["lorescope.lan"]);
    expect(() => withFile("{}", { LORESCOPE_ALLOWED_HOSTS: "https://lorescope.lan" })).toThrow(/not a host name/);
    expect(() => withFile(JSON.stringify({ allowedHosts: "lorescope.lan:3000" }))).toThrow(/not a host name/);
  });

  it("falls back to the demo without repositories", () => {
    expect(withFile("{}").config.demo).toBe(true);
  });
});

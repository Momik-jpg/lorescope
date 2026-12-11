import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../server/src/app.js";
import { DemoBackend } from "../server/src/demo/demoBackend.js";
import { ReviewStore } from "../server/src/reviews.js";

const app = buildApp({ backend: new DemoBackend(), reviews: new ReviewStore(":memory:") });
const R = "/api/repos/arena-shooter";
const as = (user: string) => ({ "x-lorescope-user": user });

beforeAll(() => app.ready());
afterAll(() => app.close());

describe("browsing", () => {
  it("lists repositories and branches", async () => {
    const repos = (await app.inject("/api/repos")).json();
    expect(repos.map((r: { name: string }) => r.name)).toEqual(["arena-shooter"]);
    const repo = (await app.inject(R)).json();
    expect(repo.branches.map((b: { name: string }) => b.name).sort()).toEqual(["hero-dash", "main"]);
  });

  it("lists a directory and reads a file", async () => {
    const tree = (await app.inject(`${R}/tree?rev=main@LATEST&path=Content`)).json();
    expect(tree.map((e: { name: string; type: string }) => `${e.type}:${e.name}`)).toEqual(["dir:Blueprints", "dir:Meshes", "dir:Textures"]);
    const png = await app.inject(`${R}/raw?rev=main@LATEST&path=Content/Textures/T_Crate_D.png`);
    expect(png.headers["content-type"]).toBe("image/png");
    expect(png.rawPayload.subarray(1, 4).toString()).toBe("PNG");
  });

  it("404s on unknown things", async () => {
    expect((await app.inject("/api/repos/nope")).statusCode).toBe(404);
    expect((await app.inject(`${R}/raw?rev=main@LATEST&path=missing.txt`)).statusCode).toBe(404);
    expect((await app.inject(`${R}/raw?rev=main@LATEST`)).statusCode).toBe(400);
  });

  it("shows history and revision changes", async () => {
    const hist = (await app.inject(`${R}/history?branch=hero-dash`)).json();
    expect(hist[0].message).toMatch(/emblem/);
    const detail = (await app.inject(`${R}/revisions/${hist[0].id}`)).json();
    expect(detail.changes).toEqual([
      { path: "Content/Meshes/SM_Crate.gltf", kind: "modified" },
      { path: "Content/Textures/T_Emblem.png", kind: "added" },
      { path: "Content/Textures/T_Placeholder.png", kind: "deleted" },
    ]);
  });

  it("diffs text and Unreal assets", async () => {
    const cmp = (await app.inject(`${R}/compare?source=hero-dash&target=main`)).json();
    const text = (await app.inject(`${R}/text-diff?from=${cmp.base}&to=${cmp.head}&path=Source/Arena/HeroCharacter.cpp`)).json();
    expect(text.hunks[0].lines.some((l: string) => l.startsWith("+void AHeroCharacter::Dash()"))).toBe(true);
    const ua = (await app.inject(`${R}/uasset-diff?from=${cmp.base}&to=${cmp.head}&path=Content/Blueprints/BP_Hero.uasset`)).json();
    expect(ua.diff.blueprint.functions.added).toEqual(["Dash", "ResetDash"]);
  });
});

describe("reviews", () => {
  it("runs a review from open to merged", async () => {
    expect((await app.inject({ method: "POST", url: `${R}/reviews`, payload: { title: "x", sourceBranch: "hero-dash", targetBranch: "main" } })).statusCode).toBe(401);
    const created = await app.inject({
      method: "POST", url: `${R}/reviews`, headers: as("lena"),
      payload: { title: "Hero dash", description: "Adds a dash", sourceBranch: "hero-dash", targetBranch: "main" },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;

    const detail = (await app.inject(`${R}/reviews/${id}`)).json();
    expect(detail.comparison.changes.length).toBe(6);

    const pin = await app.inject({ method: "POST", url: `${R}/reviews/${id}/comments`, headers: as("maya"), payload: { body: "Stripe too bright", path: "Content/Textures/T_Crate_D.png", anchor: "0.5,0.47" } });
    expect(pin.statusCode).toBe(201);
    const bad = await app.inject({ method: "POST", url: `${R}/reviews/${id}/comments`, headers: as("maya"), payload: { body: "x", anchor: "<script>" } });
    expect(bad.statusCode).toBe(400);

    await app.inject({ method: "POST", url: `${R}/reviews/${id}/verdict`, headers: as("maya"), payload: { verdict: "request_changes" } });
    expect((await app.inject(`${R}/reviews/${id}`)).json().review.status).toBe("changes_requested");
    await app.inject({ method: "POST", url: `${R}/reviews/${id}/verdict`, headers: as("maya"), payload: { verdict: "approve" } });
    expect((await app.inject(`${R}/reviews/${id}`)).json().review.status).toBe("approved");

    await app.inject({ method: "POST", url: `${R}/reviews/${id}/status`, headers: as("lena"), payload: { status: "merged" } });
    expect((await app.inject(`${R}/reviews?status=open`)).json()).toEqual([]);
    expect((await app.inject(`${R}/reviews?status=all`)).json()[0].commentCount).toBe(1);
  });

  it("rejects reviews of unknown branches", async () => {
    const res = await app.inject({ method: "POST", url: `${R}/reviews`, headers: as("lena"), payload: { title: "x", sourceBranch: "nope", targetBranch: "main" } });
    expect(res.statusCode).toBe(400);
  });
});

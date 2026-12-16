import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { buildApp, isAllowedHost } from "../server/src/app.js";
import { DemoBackend } from "../server/src/demo/demoBackend.js";
import { ReviewStore } from "../server/src/reviews.js";
import { checkPath, checkRef } from "../server/src/backend/backend.js";
import { decodePng, encodePng, PngDataError } from "../server/src/assets/png.js";

/** A demo backend whose branch list fails with a message that must not reach the browser. */
class BrokenBackend extends DemoBackend {
  override async branches(): Promise<never> {
    throw new Error("lore failed: /home/build/secret/instances/arena-shooter is locked");
  }
}

const app = buildApp({ backend: new DemoBackend(), reviews: new ReviewStore(":memory:"), allowedHosts: ["lorescope.example.com"] });
const broken = buildApp({ backend: new BrokenBackend(), reviews: new ReviewStore(":memory:") });
const R = "/api/repos/arena-shooter";
const as = (user: string) => ({ "x-lorescope-user": user });

beforeAll(() => Promise.all([app.ready(), broken.ready()]));
afterAll(() => Promise.all([app.close(), broken.close()]));

describe("host check", () => {
  const get = (host: string, url = "/api/repos") => app.inject({ url, headers: { host } });

  it("answers localhost, IP addresses and configured names", async () => {
    for (const host of ["localhost", "localhost:3000", "127.0.0.1:3000", "[::1]:3000", "192.168.1.20", "[fe80::1]", "LoreScope.Example.com:443"]) {
      expect((await get(host)).statusCode, host).toBe(200);
    }
  });

  it("refuses other names, so DNS rebinding cannot read the API", async () => {
    for (const host of ["evil.example.net", "evil.example.net:3000", "lorescope.example.com.evil.net", "[not-an-ip]", "localhost:abc"]) {
      expect((await get(host)).statusCode, host).toBe(403);
    }
    // Health checks work with any name.
    expect((await get("lb.internal", "/healthz")).statusCode).toBe(200);
  });

  it("parses Host headers strictly", () => {
    const none = new Set<string>();
    expect(isAllowedHost(undefined, none)).toBe(false);
    expect(isAllowedHost("", none)).toBe(false);
    expect(isAllowedHost("localhost.", none)).toBe(true);
    expect(isAllowedHost("[::ffff:127.0.0.1]:80", none)).toBe(true);
    expect(isAllowedHost("::1", none)).toBe(false);
    expect(isAllowedHost("999.1.1.1", none)).toBe(false);
  });
});

describe("content security policy", () => {
  it("is set on API answers and not loosened on raw SVG files", async () => {
    const api = await app.inject("/api/info");
    expect(api.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(api.headers["content-security-policy"]).toContain("object-src 'none'");
    expect(api.headers["content-security-policy"]).toContain("frame-ancestors 'self'");
    const tree = (await app.inject(`${R}/files?rev=main@LATEST`)).json() as string[];
    const svg = tree.find((p) => p.endsWith(".svg"));
    if (svg) {
      const res = await app.inject(`${R}/raw?rev=main@LATEST&path=${encodeURIComponent(svg)}`);
      expect(res.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'");
    }
  });
});

describe("server errors", () => {
  it("hide the real message of internal errors", async () => {
    const res = await broken.inject(R);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "internal error" });
  });

  it("keep the message of client errors", async () => {
    const res = await app.inject(`${R}/raw?rev=main@LATEST`);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("missing query parameter path");
  });
});

describe("arguments for the Lore CLI", () => {
  it("accepts the revisions and branches Lore uses", () => {
    for (const ok of ["main", "main@LATEST", "hero-dash@12", "feature/dash", "release-1.2", "a".repeat(64), "HEAD~1", "main^"]) {
      expect(checkRef(ok)).toBe(ok);
    }
    expect(checkPath("Content/Textures/T_Crate_D.png")).toBe("Content/Textures/T_Crate_D.png");
  });

  it("refuses anything that could be read as an option", () => {
    for (const bad of ["-h", "--output=/tmp/x", "main;rm", "main branch", "", "a\nb", "$(id)"]) {
      expect(() => checkRef(bad), bad).toThrow(/bad revision/);
    }
    expect(() => checkPath("--output=/etc/passwd")).toThrow(/bad path/);
  });

  it("answers 400 at the API", async () => {
    const urls = [
      `${R}/revisions/--help`,
      `${R}/tree?rev=--output%3D/tmp/x`,
      `${R}/files?rev=-x`,
      `${R}/raw?rev=main@LATEST&path=--output%3D/tmp/x`,
      `${R}/history?branch=--all`,
      `${R}/history?revision=-1`,
      `${R}/file-history?path=-x`,
      `${R}/compare?source=--source&target=main`,
      `${R}/compare?source=hero-dash&target=-main`,
      `${R}/text-diff?from=-a&to=main@LATEST&path=README.md`,
      `${R}/uasset-diff?from=main@LATEST&to=main@LATEST&path=x.uasset&oldPath=-x`,
    ];
    for (const url of urls) expect((await app.inject(url)).statusCode, url).toBe(400);
    expect((await app.inject(`${R}/tree?rev=main@LATEST&path=Content`)).statusCode).toBe(200);
  });
});

describe("review status", () => {
  const open = async () => {
    const res = await app.inject({ method: "POST", url: `${R}/reviews`, headers: as("lena"), payload: { title: "Dash", sourceBranch: "hero-dash", targetBranch: "main" } });
    return res.json().id as number;
  };
  const setStatus = (id: number, user: string, status: string) =>
    app.inject({ method: "POST", url: `${R}/reviews/${id}/status`, headers: as(user), payload: { status } });

  it("lets only the author close and reopen, but anyone record a merge", async () => {
    const id = await open();
    expect((await setStatus(id, "mallory", "closed")).statusCode).toBe(403);
    expect((await setStatus(id, "lena", "closed")).statusCode).toBe(200);
    expect((await setStatus(id, "mallory", "open")).statusCode).toBe(403);
    expect((await setStatus(id, "mallory", "merged")).statusCode).toBe(403);
    expect((await setStatus(id, "lena", "open")).statusCode).toBe(200);

    expect((await setStatus(id, "maya", "merged")).json().status).toBe("merged");
    expect((await setStatus(id, "maya", "open")).statusCode).toBe(403);
  });
});

describe("PNG decoding", () => {
  it("refuses pixel data that inflates beyond the image size", () => {
    const small = encodePng({ width: 2, height: 2, data: Buffer.alloc(16, 0x80) });
    expect(decodePng(small).data.length).toBe(16);
    // Same 2x2 header, but 64 MiB of zeros in the data stream.
    const bomb = Buffer.from(small);
    const idatAt = bomb.indexOf("IDAT") - 4;
    const head = bomb.subarray(0, idatAt);
    const body = deflateSync(Buffer.alloc(64 * 1024 * 1024));
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    const png = Buffer.concat([head, len, Buffer.from("IDAT"), body, Buffer.alloc(4), iend]);
    expect(() => decodePng(png)).toThrow(PngDataError);
  });
});

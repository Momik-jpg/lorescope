import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { structuredPatch } from "diff";
import type { LoreBackend } from "./backend/backend.js";
import { NotFoundError } from "./backend/backend.js";
import { ReviewStore } from "./reviews.js";
import { diffUAsset, extractThumbnail, isUAsset, parseUAsset, type UAssetInfo } from "./assets/uasset.js";
import { extensionOf, MIME, previewKind } from "../../shared/preview.js";
import type { ReviewStatus } from "../../shared/types.js";
import { VERSION } from "../../shared/version.js";

export interface AppOptions {
  backend: LoreBackend;
  reviews: ReviewStore;
  /** Directory with the built web UI, served at /. */
  webRoot?: string;
  /**
   * Header set by an authenticating reverse proxy (e.g. "remote-user").
   * When set, it is the only source of the user's name.
   */
  authHeader?: string;
  logger?: boolean;
}

const MAX_TEXT_DIFF_BYTES = 2 * 1024 * 1024;

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });
  const { backend, reviews } = opts;

  const userOf = (req: FastifyRequest): string | null => {
    if (opts.authHeader) {
      const v = req.headers[opts.authHeader.toLowerCase()];
      return typeof v === "string" && v ? v : null;
    }
    const v = req.headers["x-lorescope-user"];
    return typeof v === "string" && /^[\w.@-]{1,64}$/.test(v) ? v : null;
  };
  const requireUser = (req: FastifyRequest, reply: FastifyReply): string | null => {
    const u = userOf(req);
    if (!u) void reply.code(401).send({ error: "sign in first" });
    return u;
  };

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const code = err instanceof NotFoundError ? 404 : err.statusCode ?? 500;
    if (code >= 500) app.log.error(err);
    void reply.code(code).send({ error: err.message });
  });

  const repoGuard = async (repo: string) => {
    if (!(await backend.getRepo(repo))) throw new NotFoundError(`no repository ${repo}`);
  };

  type RepoParams = { repo: string };
  type Q = Record<string, string | undefined>;
  const str = (q: Q, key: string, fallback?: string): string => {
    const v = q[key] ?? fallback;
    if (v === undefined || v === "") {
      const e = new Error(`missing query parameter ${key}`) as Error & { statusCode: number };
      e.statusCode = 400;
      throw e;
    }
    return v;
  };
  const limitOf = (q: Q, def = 50) => Math.max(1, Math.min(500, Number(q.limit ?? def) || def));

  app.get("/api/info", async (req) => ({
    backend: backend.kind,
    user: userOf(req),
    proxyAuth: Boolean(opts.authHeader),
    version: VERSION,
  }));

  app.get("/api/repos", async () => backend.listRepos());

  app.get<{ Params: RepoParams }>("/api/repos/:repo", async (req) => {
    const repo = await backend.getRepo(req.params.repo);
    if (!repo) throw new NotFoundError(`no repository ${req.params.repo}`);
    const [branches, open] = [await backend.branches(repo.name), reviews.list(repo.name, "open")];
    return { ...repo, branches, openReviews: open.length };
  });

  app.get<{ Params: RepoParams }>("/api/repos/:repo/branches", async (req) => backend.branches(req.params.repo));

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/history", async (req) =>
    backend.history(req.params.repo, { branch: req.query.branch, revision: req.query.revision, limit: limitOf(req.query) }),
  );

  app.get<{ Params: RepoParams & { rev: string } }>("/api/repos/:repo/revisions/:rev", async (req) =>
    backend.revision(req.params.repo, req.params.rev),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/tree", async (req) =>
    backend.tree(req.params.repo, str(req.query, "rev"), req.query.path ?? ""),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/files", async (req) =>
    backend.files(req.params.repo, str(req.query, "rev")),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/file-history", async (req) =>
    backend.fileHistory(req.params.repo, str(req.query, "path"), { branch: req.query.branch, limit: limitOf(req.query, 30) }),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/raw", async (req, reply) => {
    const path = str(req.query, "path");
    const data = await backend.readFile(req.params.repo, str(req.query, "rev"), path);
    if (!data) throw new NotFoundError(`no file ${path}`);
    const ext = extensionOf(path);
    const type = MIME[ext] ?? (previewKind(path) === "text" ? "text/plain; charset=utf-8" : "application/octet-stream");
    void reply.header("content-type", type);
    // Content is addressed by revision, so it never changes for a full signature.
    void reply.header("cache-control", "private, max-age=300");
    void reply.header("x-content-type-options", "nosniff");
    if (ext === "svg") void reply.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'");
    return reply.send(data);
  });

  const uassetAt = async (repo: string, rev: string, path: string): Promise<UAssetInfo | null> => {
    const data = await backend.readFile(repo, rev, path);
    if (!data) return null;
    if (!isUAsset(data)) {
      const e = new Error(`${path} is not an Unreal package`) as Error & { statusCode: number };
      e.statusCode = 422;
      throw e;
    }
    return parseUAsset(data, { fileName: path });
  };

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/uasset", async (req) => {
    const path = str(req.query, "path");
    const info = await uassetAt(req.params.repo, str(req.query, "rev"), path);
    if (!info) throw new NotFoundError(`no file ${path}`);
    return { ...info, names: info.names.slice(0, 2000), nameCount: info.names.length };
  });

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/thumbnail", async (req, reply) => {
    const path = str(req.query, "path");
    const data = await backend.readFile(req.params.repo, str(req.query, "rev"), path);
    const thumb = data && isUAsset(data) ? extractThumbnail(data, { fileName: path }) : null;
    // Grid views ask with ?optional=1 and show an icon instead; no error noise for them.
    if (!thumb && req.query.optional) return reply.code(204).send();
    if (!data || !isUAsset(data)) throw new NotFoundError(`no Unreal package at ${path}`);
    if (!thumb) throw new NotFoundError(`${path} has no editor thumbnail`);
    return reply
      .header("content-type", thumb.mime)
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, max-age=3600")
      .send(thumb.data);
  });

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/uasset-diff", async (req) => {
    const path = str(req.query, "path");
    const oldPath = req.query.oldPath ?? path;
    const [before, after] = await Promise.all([
      uassetAt(req.params.repo, str(req.query, "from"), oldPath),
      uassetAt(req.params.repo, str(req.query, "to"), path),
    ]);
    const empty = parseUAssetEmpty();
    return {
      before: before && summarize(before),
      after: after && summarize(after),
      diff: diffUAsset(before ?? empty, after ?? empty),
    };
  });

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/text-diff", async (req) => {
    const path = str(req.query, "path");
    const oldPath = req.query.oldPath ?? path;
    const [a, b] = await Promise.all([
      backend.readFile(req.params.repo, str(req.query, "from"), oldPath),
      backend.readFile(req.params.repo, str(req.query, "to"), path),
    ]);
    if ((a?.length ?? 0) > MAX_TEXT_DIFF_BYTES || (b?.length ?? 0) > MAX_TEXT_DIFF_BYTES) {
      return { tooLarge: true, hunks: [] };
    }
    const patch = structuredPatch(oldPath, path, a?.toString("utf8") ?? "", b?.toString("utf8") ?? "", "", "", { context: 4 });
    return { tooLarge: false, hunks: patch.hunks };
  });

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/compare", async (req) =>
    backend.compareBranches(req.params.repo, str(req.query, "source"), str(req.query, "target")),
  );

  // ---------- reviews ----------

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/reviews", async (req) => {
    await repoGuard(req.params.repo);
    return reviews.list(req.params.repo, req.query.status === "all" ? "all" : "open");
  });

  app.post<{ Params: RepoParams; Body: { title?: string; description?: string; sourceBranch?: string; targetBranch?: string } }>(
    "/api/repos/:repo/reviews",
    async (req, reply) => {
      const user = requireUser(req, reply);
      if (!user) return reply;
      await repoGuard(req.params.repo);
      const { title, description = "", sourceBranch, targetBranch } = req.body ?? {};
      if (!title?.trim() || !sourceBranch || !targetBranch) return reply.code(400).send({ error: "title, sourceBranch and targetBranch are required" });
      if (sourceBranch === targetBranch) return reply.code(400).send({ error: "source and target must differ" });
      const names = new Set((await backend.branches(req.params.repo)).map((b) => b.name));
      if (!names.has(sourceBranch) || !names.has(targetBranch)) return reply.code(400).send({ error: "unknown branch" });
      const review = reviews.create({ repo: req.params.repo, title: title.trim(), description, sourceBranch, targetBranch, author: user });
      return reply.code(201).send(review);
    },
  );

  const reviewOr404 = (repo: string, id: string) => {
    const review = reviews.get(repo, Number(id));
    if (!review) throw new NotFoundError(`no review ${id}`);
    return review;
  };

  app.get<{ Params: RepoParams & { id: string } }>("/api/repos/:repo/reviews/:id", async (req) => {
    const review = reviewOr404(req.params.repo, req.params.id);
    let comparison = null;
    let comparisonError: string | null = null;
    try {
      comparison = await backend.compareBranches(req.params.repo, review.sourceBranch, review.targetBranch);
    } catch (e) {
      comparisonError = (e as Error).message;
    }
    return {
      review,
      comparison,
      comparisonError,
      comments: reviews.comments(review.id),
      verdicts: reviews.verdicts(review.id),
    };
  });

  app.post<{ Params: RepoParams & { id: string }; Body: { body?: string; path?: string; anchor?: string } }>(
    "/api/repos/:repo/reviews/:id/comments",
    async (req, reply) => {
      const user = requireUser(req, reply);
      if (!user) return reply;
      const review = reviewOr404(req.params.repo, req.params.id);
      const body = req.body?.body?.trim();
      if (!body) return reply.code(400).send({ error: "comment is empty" });
      const anchor = req.body?.anchor || null;
      if (anchor !== null && !/^(L\d{1,7}|[01](\.\d{1,6})?,[01](\.\d{1,6})?)$/.test(anchor)) {
        return reply.code(400).send({ error: "bad anchor" });
      }
      return reply.code(201).send(reviews.addComment(review.id, { author: user, body, path: req.body?.path ?? null, anchor }));
    },
  );

  app.post<{ Params: RepoParams & { id: string }; Body: { verdict?: string } }>("/api/repos/:repo/reviews/:id/verdict", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const review = reviewOr404(req.params.repo, req.params.id);
    const verdict = req.body?.verdict;
    if (verdict !== "approve" && verdict !== "request_changes") return reply.code(400).send({ error: "bad verdict" });
    if (review.status === "merged" || review.status === "closed") return reply.code(409).send({ error: "review is not open" });
    reviews.setVerdict(review.repo, review.id, user, verdict);
    return reviews.get(review.repo, review.id);
  });

  app.post<{ Params: RepoParams & { id: string }; Body: { status?: string } }>("/api/repos/:repo/reviews/:id/status", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const review = reviewOr404(req.params.repo, req.params.id);
    const status = req.body?.status as ReviewStatus | undefined;
    if (status !== "open" && status !== "closed" && status !== "merged") return reply.code(400).send({ error: "bad status" });
    reviews.setStatus(review.repo, review.id, status);
    return reviews.get(review.repo, review.id);
  });

  if (opts.webRoot && existsSync(opts.webRoot)) {
    void app.register(fastifyStatic, { root: opts.webRoot });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "not found" });
      return reply.sendFile("index.html");
    });
  }

  return app;
}

function summarize(info: UAssetInfo) {
  return {
    assetClass: info.assetClass,
    packageName: info.packageName,
    engineVersion: info.engineVersion,
    blueprint: info.blueprint,
    thumbnail: info.thumbnail,
    exportCount: info.exports.length,
    importCount: info.imports.length,
    warnings: info.warnings,
  };
}

function parseUAssetEmpty(): UAssetInfo {
  return {
    assetClass: "None",
    packageName: null,
    engineVersion: null,
    fileVersionUE4: 0,
    fileVersionUE5: null,
    legacyFileVersion: 0,
    unversioned: false,
    editorOnlyFiltered: false,
    packageFlags: 0,
    names: [],
    imports: [],
    exports: [],
    blueprint: null,
    thumbnail: null,
    warnings: [],
  };
}

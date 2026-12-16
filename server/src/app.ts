import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { isIP } from "node:net";
import { structuredPatch } from "diff";
import type { LoreBackend } from "./backend/backend.js";
import { checkPath, checkRef, NotFoundError } from "./backend/backend.js";
import { ReviewStore } from "./reviews.js";
import { diffUAsset, extractThumbnail, isUAsset, parseUAsset, type UAssetInfo } from "./assets/uasset.js";
import { extensionOf, MIME, previewKind } from "../../shared/preview.js";
import type { Review } from "../../shared/types.js";
import { VERSION } from "../../shared/version.js";
import { Webhooks, type WebhookEvent } from "./webhooks.js";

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
  /** Where review events are posted. */
  webhooks?: Webhooks;
  /**
   * Host names (besides localhost and IP addresses) that requests may be
   * addressed to. Anything else is refused, which stops DNS rebinding.
   */
  allowedHosts?: string[];
}

const MAX_TEXT_DIFF_BYTES = 2 * 1024 * 1024;
const MAX_COMMENT_CHARS = 20_000;
const FULL_SIG = /^[0-9a-f]{64}$/i;
const HEAD = /^[\w@.-]{1,128}$/;

/** Policy for the app itself. Raw SVG files get a stricter one of their own. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  // Three.js loaders fetch glTF buffers and textures embedded as data: and blob: URLs.
  "connect-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");

/**
 * Is the Host header one this server answers to? localhost and IP literals
 * always are; any other name has to be configured, so a hostile page that
 * rebinds its own DNS name to this machine cannot read from it.
 */
export function isAllowedHost(host: string | undefined, allowed: ReadonlySet<string>): boolean {
  if (!host) return false;
  const v6 = /^\[([0-9a-f:.]+)\](?::\d{1,5})?$/i.exec(host);
  if (v6) return isIP(v6[1]!) === 6;
  const m = /^([^:\s]+)(?::\d{1,5})?$/.exec(host);
  if (!m) return false;
  const name = m[1]!.toLowerCase().replace(/\.$/, "");
  return name === "localhost" || isIP(name) === 4 || allowed.has(name);
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });
  const { backend, reviews } = opts;
  const webhooks = opts.webhooks ?? new Webhooks([]);
  const notify = (event: WebhookEvent, actor: string, review: Review | null, comment?: { body: string; path: string | null }) => {
    if (review && webhooks.enabled) void webhooks.send(event, actor, review, comment);
  };

  const allowedHosts = new Set((opts.allowedHosts ?? []).map((h) => h.toLowerCase().replace(/\.$/, "")));
  app.addHook("onRequest", async (req, reply) => {
    // Health checks from load balancers may use any name and reveal nothing.
    if (req.url === "/healthz") return;
    const host = req.headers.host;
    if (!isAllowedHost(host, allowedHosts)) {
      app.log.warn(`refused request for host ${JSON.stringify(host ?? "")}; add it to allowedHosts if it is yours`);
      return reply.code(403).send({ error: "host not allowed: set publicUrl or allowedHosts (LORESCOPE_ALLOWED_HOSTS)" });
    }
  });

  app.addHook("onSend", async (_req, reply, payload) => {
    if (!reply.hasHeader("x-content-type-options")) void reply.header("x-content-type-options", "nosniff");
    if (!reply.hasHeader("content-security-policy")) void reply.header("content-security-policy", CONTENT_SECURITY_POLICY);
    void reply.header("x-frame-options", "SAMEORIGIN");
    void reply.header("referrer-policy", "same-origin");
    return payload;
  });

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
    if (code === 503) return reply.code(503).header("retry-after", "5").send({ error: err.message });
    if (code >= 500) {
      // The real message can carry paths, CLI output or stack details; keep it in the log.
      app.log.error(err);
      return reply.code(code).send({ error: "internal error" });
    }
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
  /** A revision or branch query parameter that is safe to pass to the Lore CLI. */
  const ref = (q: Q, key: string, what = "revision") => checkRef(str(q, key), what);
  const pathOf = (q: Q, key = "path") => checkPath(str(q, key));
  const optRef = (v: string | undefined, what = "revision") => (v === undefined ? undefined : checkRef(v, what));
  const limitOf = (q: Q, def = 50) => Math.max(1, Math.min(500, Number(q.limit ?? def) || def));

  app.get("/healthz", async () => ({ ok: true, version: VERSION }));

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
    backend.history(req.params.repo, { branch: optRef(req.query.branch, "branch"), revision: optRef(req.query.revision), limit: limitOf(req.query) }),
  );

  app.get<{ Params: RepoParams & { rev: string } }>("/api/repos/:repo/revisions/:rev", async (req) =>
    backend.revision(req.params.repo, checkRef(req.params.rev)),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/tree", async (req) =>
    backend.tree(req.params.repo, ref(req.query, "rev"), req.query.path ?? ""),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/files", async (req) =>
    backend.files(req.params.repo, ref(req.query, "rev")),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/file-history", async (req) =>
    backend.fileHistory(req.params.repo, pathOf(req.query), { branch: optRef(req.query.branch, "branch"), limit: limitOf(req.query, 30) }),
  );

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/raw", async (req, reply) => {
    const path = pathOf(req.query);
    const data = await backend.readFile(req.params.repo, ref(req.query, "rev"), path);
    if (!data) throw new NotFoundError(`no file ${path}`);
    const ext = extensionOf(path);
    const type = MIME[ext] ?? (previewKind(path) === "text" ? "text/plain; charset=utf-8" : "application/octet-stream");
    void reply.header("content-type", type);
    // Content addressed by a full revision signature never changes.
    void reply.header("cache-control", FULL_SIG.test(req.query.rev ?? "") ? "private, max-age=31536000, immutable" : "private, max-age=30");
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
    const path = pathOf(req.query);
    const info = await uassetAt(req.params.repo, ref(req.query, "rev"), path);
    if (!info) throw new NotFoundError(`no file ${path}`);
    return { ...info, names: info.names.slice(0, 2000), nameCount: info.names.length };
  });

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/thumbnail", async (req, reply) => {
    const path = pathOf(req.query);
    const data = await backend.readFile(req.params.repo, ref(req.query, "rev"), path);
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
    const path = pathOf(req.query);
    const oldPath = checkPath(req.query.oldPath ?? path);
    const [before, after] = await Promise.all([
      uassetAt(req.params.repo, ref(req.query, "from"), oldPath),
      uassetAt(req.params.repo, ref(req.query, "to"), path),
    ]);
    const empty = parseUAssetEmpty();
    return {
      before: before && summarize(before),
      after: after && summarize(after),
      diff: diffUAsset(before ?? empty, after ?? empty),
    };
  });

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/text-diff", async (req) => {
    const path = pathOf(req.query);
    const oldPath = checkPath(req.query.oldPath ?? path);
    const [a, b] = await Promise.all([
      backend.readFile(req.params.repo, ref(req.query, "from"), oldPath),
      backend.readFile(req.params.repo, ref(req.query, "to"), path),
    ]);
    if ((a?.length ?? 0) > MAX_TEXT_DIFF_BYTES || (b?.length ?? 0) > MAX_TEXT_DIFF_BYTES) {
      return { tooLarge: true, hunks: [] };
    }
    const patch = structuredPatch(oldPath, path, a?.toString("utf8") ?? "", b?.toString("utf8") ?? "", "", "", { context: 4 });
    return { tooLarge: false, hunks: patch.hunks };
  });

  app.get<{ Params: RepoParams; Querystring: Q }>("/api/repos/:repo/compare", async (req) =>
    backend.compareBranches(req.params.repo, ref(req.query, "source", "branch"), ref(req.query, "target", "branch")),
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
      if (title.length > 300 || description.length > MAX_COMMENT_CHARS) return reply.code(400).send({ error: "title or description too long" });
      const review = reviews.create({ repo: req.params.repo, title: title.trim(), description, sourceBranch, targetBranch, author: user });
      notify("review.opened", user, review);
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
      events: reviews.events(review.id),
    };
  });

  app.patch<{ Params: RepoParams & { id: string }; Body: { title?: string; description?: string } }>(
    "/api/repos/:repo/reviews/:id",
    async (req, reply) => {
      const user = requireUser(req, reply);
      if (!user) return reply;
      const review = reviewOr404(req.params.repo, req.params.id);
      if (review.author !== user) return reply.code(403).send({ error: "only the author can edit a review" });
      const title = req.body?.title?.trim();
      const description = req.body?.description;
      if (title !== undefined && (!title || title.length > 300)) return reply.code(400).send({ error: "bad title" });
      if (description !== undefined && (typeof description !== "string" || description.length > MAX_COMMENT_CHARS)) {
        return reply.code(400).send({ error: "bad description" });
      }
      return reviews.update(review.repo, review.id, { title, description });
    },
  );

  app.post<{ Params: RepoParams & { id: string }; Body: { body?: string; path?: string; anchor?: string; head?: string } }>(
    "/api/repos/:repo/reviews/:id/comments",
    async (req, reply) => {
      const user = requireUser(req, reply);
      if (!user) return reply;
      const review = reviewOr404(req.params.repo, req.params.id);
      const body = req.body?.body?.trim();
      if (!body) return reply.code(400).send({ error: "comment is empty" });
      if (body.length > MAX_COMMENT_CHARS) return reply.code(400).send({ error: "comment is too long" });
      const anchor = req.body?.anchor || null;
      if (anchor !== null && !/^(L\d{1,7}|[01](\.\d{1,6})?,[01](\.\d{1,6})?)$/.test(anchor)) {
        return reply.code(400).send({ error: "bad anchor" });
      }
      const head = headOf(req.body?.head);
      const path = req.body?.path || null;
      const comment = reviews.addComment(review.id, { author: user, body, path, anchor, head });
      notify("review.comment", user, review, { body, path });
      return reply.code(201).send(comment);
    },
  );

  type CommentParams = RepoParams & { id: string; cid: string };
  const commentOr404 = (repo: string, id: string, cid: string) => {
    const review = reviewOr404(repo, id);
    const comment = reviews.comment(review.id, Number(cid));
    if (!comment) throw new NotFoundError(`no comment ${cid}`);
    return { review, comment };
  };

  app.patch<{ Params: CommentParams; Body: { body?: string; resolved?: boolean } }>(
    "/api/repos/:repo/reviews/:id/comments/:cid",
    async (req, reply) => {
      const user = requireUser(req, reply);
      if (!user) return reply;
      const { review, comment } = commentOr404(req.params.repo, req.params.id, req.params.cid);
      let out = comment;
      if (req.body?.body !== undefined) {
        if (comment.author !== user) return reply.code(403).send({ error: "you can only edit your own comments" });
        const body = String(req.body.body).trim();
        if (!body || body.length > MAX_COMMENT_CHARS) return reply.code(400).send({ error: "bad comment" });
        out = reviews.editComment(review.id, comment.id, body)!;
      }
      // Anyone taking part in the review can resolve a thread.
      if (typeof req.body?.resolved === "boolean") out = reviews.resolveComment(review.id, comment.id, req.body.resolved)!;
      return out;
    },
  );

  app.delete<{ Params: CommentParams }>("/api/repos/:repo/reviews/:id/comments/:cid", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const { review, comment } = commentOr404(req.params.repo, req.params.id, req.params.cid);
    if (comment.author !== user) return reply.code(403).send({ error: "you can only delete your own comments" });
    reviews.deleteComment(review.id, comment.id);
    return { deleted: comment.id };
  });

  app.post<{ Params: RepoParams & { id: string }; Body: { verdict?: string; head?: string } }>("/api/repos/:repo/reviews/:id/verdict", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const review = reviewOr404(req.params.repo, req.params.id);
    const verdict = req.body?.verdict;
    if (verdict !== "approve" && verdict !== "request_changes") return reply.code(400).send({ error: "bad verdict" });
    if (review.status === "merged" || review.status === "closed") return reply.code(409).send({ error: "review is not open" });
    reviews.setVerdict(review.repo, review.id, user, verdict, headOf(req.body?.head));
    const updated = reviews.get(review.repo, review.id);
    notify(verdict === "approve" ? "review.approved" : "review.changes_requested", user, updated);
    return updated;
  });

  app.post<{ Params: RepoParams & { id: string }; Body: { status?: string } }>("/api/repos/:repo/reviews/:id/status", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const review = reviewOr404(req.params.repo, req.params.id);
    const status = req.body?.status;
    if (status !== "open" && status !== "closed" && status !== "merged") return reply.code(400).send({ error: "bad status" });
    // Anyone may record a merge: it is often done on the command line by a lead, not the author.
    // Closing and reopening decide whether the review goes on, which is the author's call
    // (and so is turning a review the author closed into a merged one).
    if (review.author !== user && (status !== "merged" || review.status === "closed")) {
      return reply.code(403).send({ error: "only the author can close or reopen a review" });
    }
    const wasDone = review.status === "merged" || review.status === "closed";
    reviews.setStatus(review.repo, review.id, status, user);
    const updated = reviews.get(review.repo, review.id);
    if (status === "open" && wasDone) notify("review.reopened", user, updated);
    else if (status !== "open" && review.status !== status) notify(status === "merged" ? "review.merged" : "review.closed", user, updated);
    return updated;
  });

  if (opts.webRoot && existsSync(opts.webRoot)) {
    void app.register(fastifyStatic, {
      root: opts.webRoot,
      setHeaders: (reply, path) => {
        // Vite puts a content hash in every file name under assets/.
        void reply.header("cache-control", /[\\/]assets[\\/]/.test(path) ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "not found" });
      return reply.sendFile("index.html");
    });
  }

  return app;
}

function headOf(v: unknown): string | null {
  return typeof v === "string" && HEAD.test(v) ? v : null;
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

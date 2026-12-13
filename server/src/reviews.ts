import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Review, ReviewComment, ReviewEvent, ReviewEventKind, ReviewStatus, ReviewVerdict } from "../../shared/types.js";

/**
 * Review data (change requests, comments, verdicts) lives in Lorescope's own
 * SQLite database. Lore itself stores the revisions; Lorescope only stores
 * the conversation around them.
 */
export class ReviewStore {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        source_branch TEXT NOT NULL,
        target_branch TEXT NOT NULL,
        author TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        body TEXT NOT NULL,
        path TEXT,
        anchor TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS verdicts (
        review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        verdict TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (review_id, author)
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS comments_review ON comments(review_id);
      CREATE INDEX IF NOT EXISTS events_review ON events(review_id);
      CREATE INDEX IF NOT EXISTS reviews_repo ON reviews(repo, updated_at);
    `);
    this.migrate();
  }

  /** Add columns introduced after 0.2.0 to databases created by older versions. */
  private migrate() {
    const columns = (table: string) =>
      new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map((r) => String((r as { name: string }).name)));
    const c = columns("comments");
    if (!c.has("head")) this.db.exec("ALTER TABLE comments ADD COLUMN head TEXT");
    if (!c.has("resolved")) this.db.exec("ALTER TABLE comments ADD COLUMN resolved INTEGER NOT NULL DEFAULT 0");
    if (!c.has("edited_at")) this.db.exec("ALTER TABLE comments ADD COLUMN edited_at TEXT");
    if (!columns("verdicts").has("head")) this.db.exec("ALTER TABLE verdicts ADD COLUMN head TEXT");
  }

  private static review(row: Record<string, unknown>): Review {
    return {
      id: Number(row.id),
      repo: String(row.repo),
      title: String(row.title),
      description: String(row.description),
      sourceBranch: String(row.source_branch),
      targetBranch: String(row.target_branch),
      author: String(row.author),
      status: row.status as ReviewStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      commentCount: row.comment_count === undefined ? undefined : Number(row.comment_count),
    };
  }

  private static comment(r: Record<string, unknown>): ReviewComment {
    return {
      id: Number(r.id),
      reviewId: Number(r.review_id),
      author: String(r.author),
      body: String(r.body),
      path: (r.path as string | null) ?? null,
      anchor: (r.anchor as string | null) ?? null,
      head: (r.head as string | null) ?? null,
      resolved: Boolean(r.resolved),
      createdAt: String(r.created_at),
      editedAt: (r.edited_at as string | null) ?? null,
    };
  }

  list(repo: string, status?: "open" | "all"): Review[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM comments c WHERE c.review_id = r.id) AS comment_count
         FROM reviews r WHERE r.repo = ? ${status === "open" ? "AND r.status IN ('open','approved','changes_requested')" : ""}
         ORDER BY r.updated_at DESC, r.id DESC`,
      )
      .all(repo);
    return rows.map((r) => ReviewStore.review(r as Record<string, unknown>));
  }

  get(repo: string, id: number): Review | null {
    if (!Number.isSafeInteger(id)) return null;
    const row = this.db.prepare("SELECT * FROM reviews WHERE repo = ? AND id = ?").get(repo, id);
    return row ? ReviewStore.review(row as Record<string, unknown>) : null;
  }

  create(input: { repo: string; title: string; description: string; sourceBranch: string; targetBranch: string; author: string }): Review {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO reviews (repo, title, description, source_branch, target_branch, author, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      )
      .run(input.repo, input.title, input.description, input.sourceBranch, input.targetBranch, input.author, now, now);
    const id = Number(res.lastInsertRowid);
    this.addEvent(id, input.author, "opened", now);
    return this.get(input.repo, id)!;
  }

  /** Change title and description. */
  update(repo: string, id: number, input: { title?: string; description?: string }) {
    const review = this.get(repo, id);
    if (!review) return null;
    this.db
      .prepare("UPDATE reviews SET title = ?, description = ?, updated_at = ? WHERE repo = ? AND id = ?")
      .run(input.title ?? review.title, input.description ?? review.description, new Date().toISOString(), repo, id);
    return this.get(repo, id);
  }

  /**
   * Close, merge or reopen a review. Reopening derives the status from the
   * verdicts again, so earlier approvals still count.
   */
  setStatus(repo: string, id: number, status: "open" | "closed" | "merged", author?: string) {
    const before = this.get(repo, id);
    if (!before) return;
    const now = new Date().toISOString();
    const next = status === "open" ? this.derivedStatus(id) : status;
    this.db.prepare("UPDATE reviews SET status = ?, updated_at = ? WHERE repo = ? AND id = ?").run(next, now, repo, id);
    const wasDone = before.status === "merged" || before.status === "closed";
    if (author) {
      if (status === "open" && wasDone) this.addEvent(id, author, "reopened", now);
      else if (status !== "open" && before.status !== status) this.addEvent(id, author, status, now);
    }
  }

  private derivedStatus(reviewId: number): ReviewStatus {
    const all = this.verdicts(reviewId);
    if (all.length === 0) return "open";
    return all.some((v) => v.verdict === "request_changes") ? "changes_requested" : "approved";
  }

  comments(reviewId: number): ReviewComment[] {
    return this.db
      .prepare("SELECT * FROM comments WHERE review_id = ? ORDER BY id")
      .all(reviewId)
      .map((row) => ReviewStore.comment(row as Record<string, unknown>));
  }

  comment(reviewId: number, commentId: number): ReviewComment | null {
    const row = this.db.prepare("SELECT * FROM comments WHERE review_id = ? AND id = ?").get(reviewId, commentId);
    return row ? ReviewStore.comment(row as Record<string, unknown>) : null;
  }

  addComment(
    reviewId: number,
    input: { author: string; body: string; path?: string | null; anchor?: string | null; head?: string | null },
  ): ReviewComment {
    const now = new Date().toISOString();
    const res = this.db
      .prepare("INSERT INTO comments (review_id, author, body, path, anchor, head, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(reviewId, input.author, input.body, input.path ?? null, input.anchor ?? null, input.head ?? null, now);
    this.touch(reviewId, now);
    return this.comment(reviewId, Number(res.lastInsertRowid))!;
  }

  editComment(reviewId: number, commentId: number, body: string): ReviewComment | null {
    const now = new Date().toISOString();
    this.db.prepare("UPDATE comments SET body = ?, edited_at = ? WHERE review_id = ? AND id = ?").run(body, now, reviewId, commentId);
    return this.comment(reviewId, commentId);
  }

  resolveComment(reviewId: number, commentId: number, resolved: boolean): ReviewComment | null {
    this.db.prepare("UPDATE comments SET resolved = ? WHERE review_id = ? AND id = ?").run(resolved ? 1 : 0, reviewId, commentId);
    return this.comment(reviewId, commentId);
  }

  deleteComment(reviewId: number, commentId: number) {
    this.db.prepare("DELETE FROM comments WHERE review_id = ? AND id = ?").run(reviewId, commentId);
  }

  verdicts(reviewId: number): ReviewVerdict[] {
    return this.db
      .prepare("SELECT * FROM verdicts WHERE review_id = ? ORDER BY created_at")
      .all(reviewId)
      .map((row) => {
        const r = row as Record<string, unknown>;
        return {
          reviewId: Number(r.review_id),
          author: String(r.author),
          verdict: r.verdict as ReviewVerdict["verdict"],
          head: (r.head as string | null) ?? null,
          createdAt: String(r.created_at),
        };
      });
  }

  /** Record a reviewer's verdict and derive the review status from all verdicts. */
  setVerdict(repo: string, reviewId: number, author: string, verdict: ReviewVerdict["verdict"], head: string | null = null) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO verdicts (review_id, author, verdict, head, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(review_id, author) DO UPDATE SET verdict = excluded.verdict, head = excluded.head, created_at = excluded.created_at`,
      )
      .run(reviewId, author, verdict, head, now);
    this.db.prepare("UPDATE reviews SET status = ?, updated_at = ? WHERE repo = ? AND id = ?").run(this.derivedStatus(reviewId), now, repo, reviewId);
    this.addEvent(reviewId, author, verdict === "approve" ? "approved" : "changes_requested", now);
  }

  events(reviewId: number): ReviewEvent[] {
    return this.db
      .prepare("SELECT * FROM events WHERE review_id = ? ORDER BY id")
      .all(reviewId)
      .map((row) => {
        const r = row as Record<string, unknown>;
        return { id: Number(r.id), reviewId: Number(r.review_id), author: String(r.author), kind: r.kind as ReviewEventKind, createdAt: String(r.created_at) };
      });
  }

  private addEvent(reviewId: number, author: string, kind: ReviewEventKind, at: string) {
    this.db.prepare("INSERT INTO events (review_id, author, kind, created_at) VALUES (?, ?, ?, ?)").run(reviewId, author, kind, at);
  }

  private touch(reviewId: number, at: string) {
    this.db.prepare("UPDATE reviews SET updated_at = ? WHERE id = ?").run(at, reviewId);
  }

  close() {
    this.db.close();
  }
}

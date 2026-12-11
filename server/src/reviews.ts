import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Review, ReviewComment, ReviewStatus, ReviewVerdict } from "../../shared/types.js";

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
    `);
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

  list(repo: string, status?: "open" | "all"): Review[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM comments c WHERE c.review_id = r.id) AS comment_count
         FROM reviews r WHERE r.repo = ? ${status === "open" ? "AND r.status IN ('open','approved','changes_requested')" : ""}
         ORDER BY r.updated_at DESC`,
      )
      .all(repo);
    return rows.map((r) => ReviewStore.review(r as Record<string, unknown>));
  }

  get(repo: string, id: number): Review | null {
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
    return this.get(input.repo, Number(res.lastInsertRowid))!;
  }

  setStatus(repo: string, id: number, status: ReviewStatus) {
    this.db.prepare("UPDATE reviews SET status = ?, updated_at = ? WHERE repo = ? AND id = ?").run(status, new Date().toISOString(), repo, id);
  }

  comments(reviewId: number): ReviewComment[] {
    return this.db
      .prepare("SELECT * FROM comments WHERE review_id = ? ORDER BY id")
      .all(reviewId)
      .map((row) => {
        const r = row as Record<string, unknown>;
        return {
          id: Number(r.id),
          reviewId: Number(r.review_id),
          author: String(r.author),
          body: String(r.body),
          path: (r.path as string | null) ?? null,
          anchor: (r.anchor as string | null) ?? null,
          createdAt: String(r.created_at),
        };
      });
  }

  addComment(reviewId: number, input: { author: string; body: string; path?: string | null; anchor?: string | null }): ReviewComment {
    const now = new Date().toISOString();
    const res = this.db
      .prepare("INSERT INTO comments (review_id, author, body, path, anchor, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(reviewId, input.author, input.body, input.path ?? null, input.anchor ?? null, now);
    this.db.prepare("UPDATE reviews SET updated_at = ? WHERE id = ?").run(now, reviewId);
    return this.comments(reviewId).find((c) => c.id === Number(res.lastInsertRowid))!;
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
          createdAt: String(r.created_at),
        };
      });
  }

  /** Record a reviewer's verdict and derive the review status from all verdicts. */
  setVerdict(repo: string, reviewId: number, author: string, verdict: ReviewVerdict["verdict"]) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO verdicts (review_id, author, verdict, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(review_id, author) DO UPDATE SET verdict = excluded.verdict, created_at = excluded.created_at`,
      )
      .run(reviewId, author, verdict, now);
    const all = this.verdicts(reviewId);
    const status: ReviewStatus = all.some((v) => v.verdict === "request_changes") ? "changes_requested" : "approved";
    this.setStatus(repo, reviewId, status);
  }
}

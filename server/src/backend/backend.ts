import type {
  Branch,
  BranchComparison,
  FileChange,
  RepoSummary,
  Revision,
  RevisionDetail,
  TreeEntry,
} from "../../../shared/types.js";

/**
 * Everything Lorescope needs from a Lore server. The CLI backend talks to a
 * real server through the `lore` command line; the demo backend serves a
 * built-in sample repository so the UI can be tried without one.
 *
 * Revision arguments accept anything Lore accepts: a full signature,
 * `branch@LATEST`, `branch@<number>`.
 */
export interface LoreBackend {
  readonly kind: "cli" | "demo";
  listRepos(): Promise<RepoSummary[]>;
  getRepo(repo: string): Promise<RepoSummary | null>;
  branches(repo: string): Promise<Branch[]>;
  history(repo: string, opts: { branch?: string; revision?: string; limit: number }): Promise<Revision[]>;
  revision(repo: string, revision: string): Promise<RevisionDetail>;
  tree(repo: string, revision: string, path: string): Promise<TreeEntry[]>;
  /** Every file path at a revision, sorted. */
  files(repo: string, revision: string): Promise<string[]>;
  /** File content at a revision, or null if the file does not exist there. */
  readFile(repo: string, revision: string, path: string): Promise<Buffer | null>;
  /** Changes from one revision to another. */
  diff(repo: string, from: string, to: string): Promise<FileChange[]>;
  /** What merging `source` into `target` would bring in. */
  compareBranches(repo: string, source: string, target: string): Promise<BranchComparison>;
  fileHistory(repo: string, path: string, opts: { branch?: string; limit: number }): Promise<Revision[]>;
}

export class NotFoundError extends Error {
  readonly statusCode = 404;
}

// Types shared by the server and the web UI.

export interface RepoSummary {
  name: string;
  url: string;
  description?: string;
  defaultBranch: string;
}

export interface Branch {
  name: string;
  /** Signature of the branch's latest revision, when known. */
  latest: string | null;
  latestNumber: number | null;
  protected?: boolean;
}

export interface Revision {
  /** Full revision signature (hash). */
  id: string;
  number: number | null;
  branch: string | null;
  message: string;
  author: string;
  /** ISO 8601 timestamp, when known. */
  timestamp: string | null;
  parents: string[];
}

export type ChangeKind = "added" | "modified" | "deleted" | "moved";

export interface FileChange {
  path: string;
  oldPath?: string;
  kind: ChangeKind;
}

export interface TreeEntry {
  name: string;
  path: string;
  type: "file" | "dir";
  size: number | null;
}

export interface RevisionDetail {
  revision: Revision;
  changes: FileChange[];
}

export interface BranchComparison {
  /** Revision the source branch forked from (the "before" side of the review). */
  base: string;
  /** Latest revision of the source branch (the "after" side). */
  head: string;
  changes: FileChange[];
}

export type ReviewStatus = "open" | "approved" | "changes_requested" | "merged" | "closed";

export interface Review {
  id: number;
  repo: string;
  title: string;
  description: string;
  sourceBranch: string;
  targetBranch: string;
  author: string;
  status: ReviewStatus;
  createdAt: string;
  updatedAt: string;
  commentCount?: number;
}

export interface ReviewComment {
  id: number;
  reviewId: number;
  author: string;
  body: string;
  path: string | null;
  /** Line number for text files, or a pin position "x,y" (0..1) for images. */
  anchor: string | null;
  createdAt: string;
}

export interface ReviewVerdict {
  reviewId: number;
  author: string;
  verdict: "approve" | "request_changes";
  createdAt: string;
}

export type PreviewKind = "image" | "model" | "uasset" | "audio" | "video" | "text" | "binary";

import type {
  Branch,
  BranchComparison,
  RepoSummary,
  Review,
  ReviewComment,
  ReviewEvent,
  ReviewVerdict,
  Revision,
  RevisionDetail,
  TreeEntry,
} from "../../shared/types";

const USER_KEY = "lorescope.user";

export function currentUser(): string | null {
  return localStorage.getItem(USER_KEY);
}

export function setCurrentUser(name: string | null) {
  if (name) localStorage.setItem(USER_KEY, name);
  else localStorage.removeItem(USER_KEY);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) };
  const user = currentUser();
  if (user) headers["x-lorescope-user"] = user;
  if (init?.body) headers["content-type"] = "application/json";
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

const q = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][]).toString();

const r = (repo: string) => `/api/repos/${encodeURIComponent(repo)}`;

export interface RepoDetail extends RepoSummary {
  branches: Branch[];
  openReviews: number;
}

export interface UAssetSummary {
  assetClass: string;
  packageName: string | null;
  engineVersion: string | null;
  exportCount: number;
  importCount: number;
  warnings: string[];
  thumbnail: { objectName: string; className: string; width: number; height: number; format: "png" | "jpeg" } | null;
  blueprint: {
    parentClass: string | null;
    functions: string[];
    graphs: string[];
    nodeCounts: Record<string, number>;
    graphNodeCounts: Record<string, number>;
    components: string[];
  } | null;
}

export interface UAssetFull extends Omit<UAssetSummary, "exportCount" | "importCount"> {
  names: string[];
  nameCount: number;
  imports: Array<{ classPackage: string; className: string; objectName: string }>;
  exports: Array<{ objectName: string; className: string; superName: string | null; serialSize: number; isAsset: boolean }>;
  fileVersionUE4: number;
  fileVersionUE5: number | null;
}

type AddRemove = { added: string[]; removed: string[] };
export interface UAssetDiffResponse {
  before: UAssetSummary | null;
  after: UAssetSummary | null;
  diff: {
    assetClassChanged: { from: string; to: string } | null;
    engineVersionChanged: { from: string | null; to: string | null } | null;
    exports: AddRemove;
    imports: AddRemove;
    blueprint: {
      parentClassChanged: { from: string | null; to: string | null } | null;
      functions: AddRemove;
      components: AddRemove;
      graphs: AddRemove;
      nodeCounts: Array<{ node: string; from: number; to: number }>;
      graphNodeCounts: Array<{ graph: string; from: number; to: number }>;
    } | null;
  };
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface ReviewDetail {
  review: Review;
  comparison: BranchComparison | null;
  comparisonError: string | null;
  comments: ReviewComment[];
  verdicts: ReviewVerdict[];
  events: ReviewEvent[];
}

export const api = {
  info: () => request<{ backend: "cli" | "demo"; user: string | null; proxyAuth: boolean; version: string }>("/api/info"),
  repos: () => request<RepoSummary[]>("/api/repos"),
  repo: (repo: string) => request<RepoDetail>(r(repo)),
  history: (repo: string, branch: string, limit = 50) => request<Revision[]>(`${r(repo)}/history?${q({ branch, limit })}`),
  revision: (repo: string, rev: string) => request<RevisionDetail>(`${r(repo)}/revisions/${encodeURIComponent(rev)}`),
  tree: (repo: string, rev: string, path: string) => request<TreeEntry[]>(`${r(repo)}/tree?${q({ rev, path })}`),
  fileHistory: (repo: string, path: string, branch?: string) => request<Revision[]>(`${r(repo)}/file-history?${q({ path, branch })}`),
  rawUrl: (repo: string, rev: string, path: string) => `${r(repo)}/raw?${q({ rev, path })}`,
  thumbnailUrl: (repo: string, rev: string, path: string, optional = false) =>
    `${r(repo)}/thumbnail?${q({ rev, path, optional: optional ? 1 : undefined })}`,
  files: (repo: string, rev: string) => request<string[]>(`${r(repo)}/files?${q({ rev })}`),
  uasset: (repo: string, rev: string, path: string) => request<UAssetFull>(`${r(repo)}/uasset?${q({ rev, path })}`),
  uassetDiff: (repo: string, from: string, to: string, path: string, oldPath?: string) =>
    request<UAssetDiffResponse>(`${r(repo)}/uasset-diff?${q({ from, to, path, oldPath })}`),
  textDiff: (repo: string, from: string, to: string, path: string, oldPath?: string) =>
    request<{ tooLarge: boolean; hunks: Hunk[] }>(`${r(repo)}/text-diff?${q({ from, to, path, oldPath })}`),
  reviews: (repo: string, status: "open" | "all") => request<Review[]>(`${r(repo)}/reviews?${q({ status })}`),
  review: (repo: string, id: number) => request<ReviewDetail>(`${r(repo)}/reviews/${id}`),
  createReview: (repo: string, body: { title: string; description: string; sourceBranch: string; targetBranch: string }) =>
    request<Review>(`${r(repo)}/reviews`, { method: "POST", body: JSON.stringify(body) }),
  updateReview: (repo: string, id: number, body: { title?: string; description?: string }) =>
    request<Review>(`${r(repo)}/reviews/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  comment: (repo: string, id: number, body: { body: string; path?: string; anchor?: string; head?: string }) =>
    request<ReviewComment>(`${r(repo)}/reviews/${id}/comments`, { method: "POST", body: JSON.stringify(body) }),
  editComment: (repo: string, id: number, cid: number, body: string) =>
    request<ReviewComment>(`${r(repo)}/reviews/${id}/comments/${cid}`, { method: "PATCH", body: JSON.stringify({ body }) }),
  resolveComment: (repo: string, id: number, cid: number, resolved: boolean) =>
    request<ReviewComment>(`${r(repo)}/reviews/${id}/comments/${cid}`, { method: "PATCH", body: JSON.stringify({ resolved }) }),
  deleteComment: (repo: string, id: number, cid: number) =>
    request<{ deleted: number }>(`${r(repo)}/reviews/${id}/comments/${cid}`, { method: "DELETE" }),
  verdict: (repo: string, id: number, verdict: "approve" | "request_changes", head?: string) =>
    request<Review>(`${r(repo)}/reviews/${id}/verdict`, { method: "POST", body: JSON.stringify({ verdict, head }) }),
  setStatus: (repo: string, id: number, status: "open" | "closed" | "merged") =>
    request<Review>(`${r(repo)}/reviews/${id}/status`, { method: "POST", body: JSON.stringify({ status }) }),
};

import { lazy, Suspense, useState } from "react";
import { api } from "../api";
import { previewKind } from "../../../shared/preview";
import type { FileChange, ReviewComment } from "../../../shared/types";
import { ImageCompare, type Pin } from "./ImageCompare";
// three.js is most of the bundle; load it only when a 3D model is opened.
const LazyModelCompare = lazy(() => import("./ModelViewer").then((m) => ({ default: m.ModelCompare })));
function ModelCompare(props: { before: string | null; after: string | null; path: string }) {
  return (
    <Suspense fallback={<div className="empty">Loading 3D viewer…</div>}>
      <LazyModelCompare {...props} />
    </Suspense>
  );
}
import { TextDiff, TextView } from "./TextView";
import { UAssetDiffView, UAssetView } from "./UAssetView";

/** Preview of one file at one revision. */
export function FilePreview({ repo, rev, path }: { repo: string; rev: string; path: string }) {
  const url = api.rawUrl(repo, rev, path);
  switch (previewKind(path)) {
    case "image":
      return <ImageCompare before={null} after={url} />;
    case "model":
      return <ModelCompare before={null} after={url} path={path} />;
    case "uasset":
      return <UAssetView repo={repo} rev={rev} path={path} />;
    case "audio":
      return <audio controls src={url} style={{ width: "100%" }} />;
    case "video":
      return <video controls src={url} style={{ maxWidth: "100%" }} />;
    case "text":
      return <TextView url={url} path={path} />;
    default:
      return (
        <div className="empty">
          No preview for this file type. <a href={url} download>Download</a>
        </div>
      );
  }
}

/** Before/after view of one changed file. */
export function ChangeViewer({
  repo, from, to, change, comments = [], onComment,
}: {
  repo: string;
  from: string;
  to: string;
  change: FileChange;
  comments?: ReviewComment[];
  onComment?: (anchor: string, body: string) => Promise<void>;
}) {
  const oldPath = change.oldPath ?? change.path;
  const before = change.kind === "added" ? null : api.rawUrl(repo, from, oldPath);
  const after = change.kind === "deleted" ? null : api.rawUrl(repo, to, change.path);
  const kind = previewKind(change.path);

  if (kind === "image") {
    return <ImageChange before={before} after={after} comments={comments} onComment={onComment} />;
  }
  if (kind === "model") return <ModelCompare before={before} after={after} path={change.path} />;
  if (kind === "uasset") {
    if (change.kind === "deleted") return <UAssetView repo={repo} rev={from} path={oldPath} />;
    if (change.kind === "added") return <UAssetView repo={repo} rev={to} path={change.path} />;
    return (
      <UAssetDiffView
        repo={repo}
        from={from}
        to={to}
        path={change.path}
        oldPath={change.oldPath}
        thumbs={(b, a) => <ImageChange before={b} after={a} comments={comments} onComment={onComment} />}
      />
    );
  }
  if (kind === "text") {
    return (
      <TextDiff
        repo={repo}
        from={from}
        to={to}
        path={change.path}
        oldPath={change.oldPath}
        comments={comments}
        onComment={onComment ? (line, body) => onComment(`L${line}`, body) : undefined}
      />
    );
  }
  if (kind === "audio") {
    return (
      <div className="side-by-side">
        <div>{before && <audio controls src={before} />}</div>
        <div>{after && <audio controls src={after} />}</div>
      </div>
    );
  }
  return (
    <div className="empty">
      Binary file changed. {before && <a href={before} download>Before</a>} {after && <a href={after} download>After</a>}
    </div>
  );
}

export function changeIcon(path: string, type: "file" | "dir" = "file") {
  if (type === "dir") return "📁";
  return { image: "🖼️", model: "🧊", uasset: "🔷", audio: "🔊", video: "🎞️", text: "📄", binary: "📦" }[previewKind(path)];
}

function ImageChange({
  before, after, comments, onComment,
}: {
  before: string | null;
  after: string | null;
  comments: ReviewComment[];
  onComment?: (anchor: string, body: string) => Promise<void>;
}) {
  const [pending, setPending] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState("");
  const pins: Pin[] = comments
    .filter((c) => c.anchor?.includes(","))
    .map((c, i) => {
      const [x, y] = c.anchor!.split(",").map(Number);
      return { id: c.id, x: x!, y: y!, label: String(i + 1), title: `${c.author}: ${c.body}` };
    });
  if (pending) pins.push({ id: -1, x: pending.x, y: pending.y, label: "+", title: "New comment" });
  return (
    <>
      <ImageCompare
        before={before}
        after={after}
        pins={pins}
        onPick={onComment && after ? (x, y) => setPending({ x, y }) : undefined}
      />
      {pending && onComment && (
        <div className="comment pin-form">
          <div className="meta">New comment at the marked spot</div>
          <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="What should change here?" />
          <div className="row" style={{ marginTop: 6 }}>
            <button
              className="primary"
              disabled={!draft.trim()}
              onClick={async () => {
                await onComment(`${pending.x.toFixed(4)},${pending.y.toFixed(4)}`, draft);
                setDraft("");
                setPending(null);
              }}
            >
              Pin comment
            </button>
            <button onClick={() => setPending(null)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}

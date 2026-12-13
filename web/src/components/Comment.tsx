import { createContext, useContext, useState, type ReactNode } from "react";
import { api, currentUser } from "../api";
import { renderMarkdown } from "../lib/markdown";
import { timeAgo } from "../lib/router";
import type { ReviewComment } from "../../../shared/types";

/** What a comment needs to know about the review it belongs to. */
export interface ReviewContextValue {
  repo: string;
  reviewId: number;
  /** Current head of the review's source branch. */
  head: string | null;
  reload: () => void;
}

export const ReviewContext = createContext<ReviewContextValue | null>(null);

/** One comment: Markdown body, edit and delete for its author, resolve for everyone. */
export function CommentCard({ c, label }: { c: ReviewComment; label?: ReactNode }) {
  const ctx = useContext(ReviewContext);
  const me = currentUser();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(c.body);
  const [showResolved, setShowResolved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const outdated = Boolean(ctx?.head && c.head && c.head !== ctx.head);
  const mine = me !== null && me === c.author;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      ctx?.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (c.resolved && !showResolved) {
    return (
      <div className="comment resolved-stub">
        {label}<span className="muted">✓ Resolved: <b>{c.author}</b>: {c.body.split("\n")[0]!.slice(0, 80)}</span>
        <button className="link-button" onClick={() => setShowResolved(true)}>Show</button>
      </div>
    );
  }

  return (
    <div className={`comment ${c.resolved ? "is-resolved" : ""}`} id={`comment-${c.id}`}>
      <div className="meta">
        {label}
        <b>{c.author}</b> · <a className="muted" href={`#comment-${c.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`comment-${c.id}`)?.scrollIntoView({ block: "center" }); }} title={new Date(c.createdAt).toLocaleString()}>{timeAgo(c.createdAt)}</a>
        {c.editedAt && <span className="muted" title={new Date(c.editedAt).toLocaleString()}> · edited</span>}
        {outdated && <span className="badge outdated" title="Written for an older revision of the branch">outdated</span>}
        {c.resolved && <span className="badge approved">resolved</span>}
        <span className="spacer" />
        {ctx && me && (
          <span className="comment-actions">
            {c.path && (
              <button className="link-button" onClick={() => run(() => api.resolveComment(ctx.repo, ctx.reviewId, c.id, !c.resolved))}>
                {c.resolved ? "Unresolve" : "Resolve"}
              </button>
            )}
            {mine && !editing && <button className="link-button" onClick={() => { setDraft(c.body); setEditing(true); }}>Edit</button>}
            {mine && (
              <button
                className="link-button danger"
                onClick={() => {
                  if (window.confirm("Delete this comment?")) void run(() => api.deleteComment(ctx.repo, ctx.reviewId, c.id));
                }}
              >
                Delete
              </button>
            )}
          </span>
        )}
      </div>
      {editing ? (
        <div>
          <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="row" style={{ marginTop: 6 }}>
            <button className="primary" disabled={!draft.trim()} onClick={() => run(async () => { await api.editComment(ctx!.repo, ctx!.reviewId, c.id, draft); setEditing(false); })}>Save</button>
            <button onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="markdown comment-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(c.body) }} />
      )}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

/** Text box that sends on Ctrl+Enter / Cmd+Enter. */
export function CommentBox({
  placeholder, onSubmit, onCancel, autoFocus, compact,
}: {
  placeholder: string;
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
  autoFocus?: boolean;
  compact?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(draft);
      setDraft("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="comment-box">
      <textarea
        className={compact ? "compact" : ""}
        autoFocus={autoFocus}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void send();
          }
          if (e.key === "Escape" && onCancel) onCancel();
        }}
      />
      <div className="row" style={{ marginTop: 6 }}>
        <button className="primary" disabled={!draft.trim() || busy} onClick={() => void send()}>Comment</button>
        {onCancel && <button onClick={onCancel}>Cancel</button>}
        <span className="muted hint">Markdown works. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> sends.</span>
      </div>
      {error && <div className="error">{error}</div>}
    </div>
  );
}

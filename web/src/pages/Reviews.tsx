import { useState } from "react";
import { api, currentUser, type RepoDetail } from "../api";
import { go, href, shortRev, timeAgo, useAsync } from "../lib/router";
import { renderMarkdown } from "../lib/markdown";
import { ChangeList } from "./Repo";

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  approved: "Approved",
  changes_requested: "Changes requested",
  merged: "Merged",
  closed: "Closed",
};

export function ReviewsRouter({ repo, args, onChange }: { repo: RepoDetail; args: string[]; onChange: () => void }) {
  if (args[0] === "new") return <NewReview repo={repo} onCreated={onChange} />;
  if (args[0]) return <ReviewPage repo={repo} id={Number(args[0])} onChange={onChange} />;
  return <ReviewList repo={repo} />;
}

function ReviewList({ repo }: { repo: RepoDetail }) {
  const [filter, setFilter] = useState<"open" | "all">("open");
  const { data, error } = useAsync(() => api.reviews(repo.name, filter), [repo.name, filter]);
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <select value={filter} onChange={(e) => setFilter(e.target.value as "open" | "all")}>
          <option value="open">Open</option>
          <option value="all">All</option>
        </select>
        <span className="spacer" />
        <a href={href(repo.name, "reviews", "new")}><button className="primary">New review</button></a>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card">
        <ul className="list">
          {data?.map((r) => (
            <li key={r.id}>
              <span className={`badge ${r.status}`}>{STATUS_LABEL[r.status]}</span>
              <div className="grow">
                <a href={href(repo.name, "reviews", r.id)}>{r.title}</a>
                <div className="muted" style={{ fontSize: 12 }}>
                  #{r.id} · {r.sourceBranch} → {r.targetBranch} · by {r.author} · updated {timeAgo(r.updatedAt)}
                </div>
              </div>
              {r.commentCount ? <span className="muted">💬 {r.commentCount}</span> : null}
            </li>
          ))}
          {data && data.length === 0 && <li className="muted">No reviews yet. Open one to discuss a branch before it lands.</li>}
        </ul>
      </div>
    </>
  );
}

function NewReview({ repo, onCreated }: { repo: RepoDetail; onCreated: () => void }) {
  const others = repo.branches.filter((b) => b.name !== repo.defaultBranch);
  const [source, setSource] = useState(others[0]?.name ?? "");
  const [target, setTarget] = useState(repo.defaultBranch);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try {
      const r = await api.createReview(repo.name, { title, description, sourceBranch: source, targetBranch: target });
      onCreated();
      go(repo.name, "reviews", r.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="card">
      <div className="card-head"><b>New review</b></div>
      <div className="card-body" style={{ display: "grid", gap: 12, maxWidth: 720 }}>
        <div className="row">
          <label>Merge</label>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            {repo.branches.map((b) => <option key={b.name}>{b.name}</option>)}
          </select>
          <label>into</label>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {repo.branches.map((b) => <option key={b.name}>{b.name}</option>)}
          </select>
        </div>
        <input type="text" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea placeholder="What changed and what should reviewers look at?" value={description} onChange={(e) => setDescription(e.target.value)} />
        {!currentUser() && <div className="muted">Sign in (top right) to open a review.</div>}
        {error && <div className="error">{error}</div>}
        <div><button className="primary" disabled={!title.trim() || !source || source === target || !currentUser()} onClick={submit}>Open review</button></div>
      </div>
    </div>
  );
}

function ReviewPage({ repo, id, onChange }: { repo: RepoDetail; id: number; onChange: () => void }) {
  const { data, error, reload } = useAsync(() => api.review(repo.name, id), [repo.name, id]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const { review, comparison, comments, verdicts } = data;
  const me = currentUser();
  const closed = review.status === "merged" || review.status === "closed";

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      reload();
      onChange();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const general = comments.filter((c) => !c.path);
  return (
    <>
      <div className="card">
        <div className="card-body">
          <div className="row">
            <h2 style={{ margin: 0 }}>{review.title} <span className="muted">#{review.id}</span></h2>
            <span className={`badge ${review.status}`}>{STATUS_LABEL[review.status]}</span>
          </div>
          <div className="muted" style={{ margin: "6px 0" }}>
            <b>{review.author}</b> wants to merge <code>{review.sourceBranch}</code> into <code>{review.targetBranch}</code> · opened {timeAgo(review.createdAt)}
            {comparison && <> · base <code>{shortRev(comparison.base)}</code> → head <code>{shortRev(comparison.head)}</code></>}
          </div>
          {review.description && <div className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(review.description) }} />}
          <div className="row">
            {verdicts.map((v) => (
              <span key={v.author} className={`badge ${v.verdict === "approve" ? "approved" : "changes_requested"}`}>
                {v.verdict === "approve" ? "✓" : "✗"} {v.author}
              </span>
            ))}
          </div>
          {me && (
            <div className="row" style={{ marginTop: 12 }}>
              {!closed && (
                <>
                  <button className="green" disabled={busy} onClick={() => act(() => api.verdict(repo.name, id, "approve"))}>Approve</button>
                  <button className="red" disabled={busy} onClick={() => act(() => api.verdict(repo.name, id, "request_changes"))}>Request changes</button>
                  <button disabled={busy} title="Record that the branch was merged with lore branch merge" onClick={() => act(() => api.setStatus(repo.name, id, "merged"))}>Mark as merged</button>
                  <button disabled={busy} onClick={() => act(() => api.setStatus(repo.name, id, "closed"))}>Close</button>
                </>
              )}
              {closed && <button disabled={busy} onClick={() => act(() => api.setStatus(repo.name, id, "open"))}>Reopen</button>}
            </div>
          )}
          {!closed && (
            <details style={{ marginTop: 10 }}>
              <summary className="muted">Merge from the command line</summary>
              <pre className="mono">{`lore branch switch ${review.targetBranch}\nlore sync\nlore branch merge ${review.sourceBranch} --message "Merge ${review.sourceBranch} (review #${review.id})"\nlore push`}</pre>
            </details>
          )}
          {actionError && <div className="error">{actionError}</div>}
        </div>
      </div>

      <h2>Conversation</h2>
      {general.map((c) => (
        <div className="comment" key={c.id}>
          <div className="meta"><b>{c.author}</b> · {timeAgo(c.createdAt)}</div>
          <p>{c.body}</p>
        </div>
      ))}
      {comments.filter((c) => c.path).length > 0 && (
        <p className="muted">{comments.filter((c) => c.path).length} comment(s) on files below.</p>
      )}
      {me ? (
        <div style={{ marginTop: 10 }}>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Leave a comment" />
          <button className="primary" style={{ marginTop: 6 }} disabled={!body.trim() || busy} onClick={() => act(async () => { await api.comment(repo.name, id, { body }); setBody(""); })}>
            Comment
          </button>
        </div>
      ) : (
        <p className="muted">Sign in to comment.</p>
      )}

      <h2>Files</h2>
      {me && !closed && <div className="tip">💡 Click a line number in a code diff to comment on that line. Click on a changed image to pin a comment to that spot.</div>}
      {data.comparisonError && <div className="error">Could not compare branches: {data.comparisonError}</div>}
      {comparison && (
        <ChangeList
          repo={repo.name}
          from={comparison.base}
          to={comparison.head}
          changes={comparison.changes}
          commentsFor={(path) => comments.filter((c) => c.path === path)}
          onComment={me ? async (path, anchor, text) => { await api.comment(repo.name, id, { body: text, path, anchor: anchor || undefined }); reload(); } : undefined}
        />
      )}
    </>
  );
}

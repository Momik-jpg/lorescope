import { useMemo, useState } from "react";
import { api, currentUser, type RepoDetail } from "../api";
import { CommentBox, CommentCard, ReviewContext } from "../components/Comment";
import type { ReviewComment, ReviewEvent } from "../../../shared/types";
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
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
  const { data, error } = useAsync(() => api.reviews(repo.name, filter), [repo.name, filter]);
  const me = currentUser();
  const needle = query.trim().toLowerCase();
  const shown = (data ?? []).filter(
    (r) =>
      (!mine || r.author === me) &&
      (!needle || [r.title, r.sourceBranch, r.targetBranch, r.author, `#${r.id}`].some((v) => v.toLowerCase().includes(needle))),
  );
  const counts = (data ?? []).reduce<Record<string, number>>((acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc), {});
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <select value={filter} onChange={(e) => setFilter(e.target.value as "open" | "all")} aria-label="Which reviews">
          <option value="open">Open</option>
          <option value="all">All</option>
        </select>
        <input className="filter" placeholder="Search title, branch, author…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {me && (
          <label className="inline-check muted">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Opened by me
          </label>
        )}
        <span className="spacer" />
        {Object.entries(counts).map(([k, n]) => <span key={k} className={`badge ${k}`}>{n} {STATUS_LABEL[k]?.toLowerCase()}</span>)}
        <a href={href(repo.name, "reviews", "new")}><button className="primary">New review</button></a>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card">
        <ul className="list">
          {shown.map((r) => (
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
          {data && data.length > 0 && shown.length === 0 && <li className="muted">No reviews match.</li>}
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

const EVENT_TEXT: Record<ReviewEvent["kind"], string> = {
  opened: "opened this review",
  approved: "approved",
  changes_requested: "requested changes",
  merged: "marked this review as merged",
  closed: "closed this review",
  reopened: "reopened this review",
};
const EVENT_ICON: Record<ReviewEvent["kind"], string> = { opened: "○", approved: "✓", changes_requested: "✗", merged: "⑂", closed: "■", reopened: "↺" };

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copy-button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked: the text is still selectable */
        }
      }}
    >
      {done ? "Copied ✓" : "Copy"}
    </button>
  );
}

function ReviewPage({ repo, id, onChange }: { repo: RepoDetail; id: number; onChange: () => void }) {
  const { data, error, reload } = useAsync(() => api.review(repo.name, id), [repo.name, id]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const timeline = useMemo(() => {
    if (!data) return [];
    const items: Array<{ at: string; key: string; comment?: ReviewComment; event?: ReviewEvent }> = [
      ...data.comments.filter((c) => !c.path).map((c) => ({ at: c.createdAt, key: `c${c.id}`, comment: c })),
      ...data.events.map((e) => ({ at: e.createdAt, key: `e${e.id}`, event: e })),
    ];
    return items.sort((a, b) => a.at.localeCompare(b.at));
  }, [data]);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const { review, comparison, comments, verdicts } = data;
  const me = currentUser();
  const closed = review.status === "merged" || review.status === "closed";
  const head = comparison?.head ?? null;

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

  const fileComments = comments.filter((c) => c.path);
  const unresolved = fileComments.filter((c) => !c.resolved).length;
  const stale = verdicts.filter((v) => v.head && head && v.head !== head);
  const myVerdict = verdicts.find((v) => v.author === me);
  const mergeCommands = `lore branch switch ${review.targetBranch}\nlore sync\nlore branch merge ${review.sourceBranch} --message "Merge ${review.sourceBranch} (review #${review.id})"\nlore push`;
  return (
    <ReviewContext.Provider value={{ repo: repo.name, reviewId: id, head, reload }}>
      <div className="card">
        <div className="card-body">
          {editing ? (
            <div style={{ display: "grid", gap: 8 }}>
              <input type="text" value={draftTitle} onChange={(e) => setDraftTitle(e.target.value)} aria-label="Title" />
              <textarea value={draftDescription} onChange={(e) => setDraftDescription(e.target.value)} aria-label="Description" />
              <div className="row">
                <button className="primary" disabled={busy || !draftTitle.trim()} onClick={() => act(async () => { await api.updateReview(repo.name, id, { title: draftTitle, description: draftDescription }); setEditing(false); })}>Save</button>
                <button onClick={() => setEditing(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <>
              <div className="row">
                <h2 style={{ margin: 0 }}>{review.title} <span className="muted">#{review.id}</span></h2>
                <span className={`badge ${review.status}`}>{STATUS_LABEL[review.status]}</span>
                <span className="spacer" />
                {me === review.author && (
                  <button className="link-button" onClick={() => { setDraftTitle(review.title); setDraftDescription(review.description); setEditing(true); }}>Edit</button>
                )}
              </div>
              <div className="muted" style={{ margin: "6px 0" }}>
                <b>{review.author}</b> wants to merge <code>{review.sourceBranch}</code> into <code>{review.targetBranch}</code> · opened {timeAgo(review.createdAt)}
                {comparison && <> · base <code>{shortRev(comparison.base)}</code> → head <code>{shortRev(comparison.head)}</code></>}
              </div>
              {review.description && <div className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(review.description) }} />}
            </>
          )}
          <div className="row">
            {verdicts.map((v) => {
              const old = Boolean(v.head && head && v.head !== head);
              return (
                <span
                  key={v.author}
                  className={`badge ${v.verdict === "approve" ? "approved" : "changes_requested"} ${old ? "stale" : ""}`}
                  title={old ? `Given for ${shortRev(v.head!)}; the branch has new revisions since` : `${timeAgo(v.createdAt)}`}
                >
                  {v.verdict === "approve" ? "✓" : "✗"} {v.author}{old ? " (older revision)" : ""}
                </span>
              );
            })}
            {unresolved > 0 && <span className="badge changes_requested">{unresolved} unresolved file comment{unresolved === 1 ? "" : "s"}</span>}
          </div>
          {stale.length > 0 && !closed && (
            <div className="tip">The branch changed after {stale.map((v) => v.author).join(", ")} gave a verdict. Ask for another look before merging.</div>
          )}
          {me && (
            <div className="row" style={{ marginTop: 12 }}>
              {!closed && (
                <>
                  <button className="green" disabled={busy} onClick={() => act(() => api.verdict(repo.name, id, "approve", head ?? undefined))}>
                    {myVerdict?.verdict === "approve" && myVerdict.head && myVerdict.head !== head ? "Approve again" : "Approve"}
                  </button>
                  <button className="red" disabled={busy} onClick={() => act(() => api.verdict(repo.name, id, "request_changes", head ?? undefined))}>Request changes</button>
                  <button disabled={busy} title="Record that the branch was merged with lore branch merge" onClick={() => act(() => api.setStatus(repo.name, id, "merged"))}>Mark as merged</button>
                  {me === review.author && <button disabled={busy} onClick={() => act(() => api.setStatus(repo.name, id, "closed"))}>Close</button>}
                </>
              )}
              {closed && me === review.author && <button disabled={busy} onClick={() => act(() => api.setStatus(repo.name, id, "open"))}>Reopen</button>}
            </div>
          )}
          {!closed && (
            <details style={{ marginTop: 10 }}>
              <summary className="muted">Merge from the command line</summary>
              <div className="copyable">
                <pre className="mono">{mergeCommands}</pre>
                <CopyButton text={mergeCommands} />
              </div>
            </details>
          )}
          {actionError && <div className="error">{actionError}</div>}
        </div>
      </div>

      <h2>Conversation</h2>
      <div className="timeline">
        {timeline.map((item) =>
          item.comment ? (
            <CommentCard key={item.key} c={item.comment} />
          ) : (
            <div key={item.key} className={`timeline-event ${item.event!.kind}`}>
              <span className="dot">{EVENT_ICON[item.event!.kind]}</span>
              <span><b>{item.event!.author}</b> {EVENT_TEXT[item.event!.kind]} · <span className="muted">{timeAgo(item.event!.createdAt)}</span></span>
            </div>
          ),
        )}
      </div>
      {fileComments.length > 0 && (
        <p className="muted">{fileComments.length} comment{fileComments.length === 1 ? "" : "s"} on files below{unresolved ? `, ${unresolved} unresolved` : ""}.</p>
      )}
      {me ? (
        <div style={{ marginTop: 10 }}>
          <CommentBox placeholder="Leave a comment" onSubmit={async (body) => { await api.comment(repo.name, id, { body, head: head ?? undefined }); reload(); onChange(); }} />
        </div>
      ) : (
        <p className="muted">Sign in to comment.</p>
      )}

      <h2>Files</h2>
      {me && !closed && <div className="tip">💡 Click a line number in a code diff to comment on that line. Click on a changed image to pin a comment to that spot. Press <kbd>j</kbd> / <kbd>k</kbd> to move between files and <kbd>v</kbd> to mark one as viewed.</div>}
      {data.comparisonError && <div className="error">Could not compare branches: {data.comparisonError}</div>}
      {comparison && (
        <ChangeList
          repo={repo.name}
          from={comparison.base}
          to={comparison.head}
          changes={comparison.changes}
          viewedKey={`${repo.name}.${id}.${comparison.head}`}
          commentsFor={(path) => comments.filter((c) => c.path === path)}
          onComment={me ? async (path, anchor, text) => { await api.comment(repo.name, id, { body: text, path, anchor: anchor || undefined, head: head ?? undefined }); reload(); } : undefined}
        />
      )}
    </ReviewContext.Provider>
  );
}

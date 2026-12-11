import { ReviewsRouter } from "./Reviews";
import { useEffect, useState } from "react";
import { FileFinder } from "../components/FileFinder";
import { api, currentUser, type RepoDetail } from "../api";
import { go, href, shortRev, timeAgo, useAsync, formatBytes } from "../lib/router";
import { ChangeViewer, changeIcon, FilePreview } from "../components/Preview";
import type { FileChange } from "../../../shared/types";
import { previewKind } from "../../../shared/preview";
import { renderMarkdown } from "../lib/markdown";

export function Home() {
  const { data, error } = useAsync(() => api.repos(), []);
  const info = useAsync(() => api.info(), []);
  const demo = info.data?.backend === "demo";
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const first = data[0];
  return (
    <>
      <section className="hero">
        <h1>See what changed in your game, not just that it changed.</h1>
        <p className="muted">
          Lorescope shows the history of your Lore repositories and lets your team review branches before they land, with real previews for Blueprints, textures, meshes and code.
        </p>
        {demo && first && (
          <div className="row">
            <a href={href(first.name, "reviews", 1)}><button className="primary big">Open the sample review →</button></a>
            <a href={href(first.name, "files", `${first.defaultBranch}@LATEST`)}><button className="big">Browse the sample project</button></a>
          </div>
        )}
        <ol className="steps">
          <li><b>Browse</b><span>Open any file at any revision. Blueprints, images and 3D models get a real preview.</span></li>
          <li><b>Review</b><span>Open a review from a feature branch. Every changed asset shows before and after.</span></li>
          <li><b>Discuss</b><span>Comment on code lines or pin comments onto a texture, then approve or request changes.</span></li>
        </ol>
      </section>
      <h2>Repositories</h2>
      {!data.length && <div className="empty">No repositories configured yet. Add one to <code>lorescope.json</code> (see the README) and restart.</div>}
      <div className="repo-grid">
        {data.map((r) => <RepoCard key={r.name} repo={r} />)}
      </div>
    </>
  );
}

function RepoCard({ repo }: { repo: import("../../../shared/types").RepoSummary }) {
  const detail = useAsync(() => api.repo(repo.name), [repo.name]);
  const last = useAsync(() => api.history(repo.name, repo.defaultBranch, 1), [repo.name, repo.defaultBranch]);
  const d = detail.data;
  const latest = last.data?.[0];
  return (
    <div className="card repo-card" style={{ padding: 16 }}>
      <h2><a href={href(repo.name)} style={{ color: "inherit" }}>📦 {repo.name}</a></h2>
      {repo.description && <p className="muted">{repo.description}</p>}
      {latest && (
        <p style={{ fontSize: 13 }}>
          Latest on <b>{repo.defaultBranch}</b>: <a href={href(repo.name, "revision", latest.id)}>{latest.message.split("\n")[0]}</a>{" "}
          <span className="muted">· {timeAgo(latest.timestamp)}</span>
        </p>
      )}
      <div className="repo-meta">
        <span>⑂ {d ? `${d.branches.length} branch${d.branches.length === 1 ? "" : "es"}` : "…"}</span>
        <span>💬 {d ? `${d.openReviews} open review${d.openReviews === 1 ? "" : "s"}` : "…"}</span>
        <span className="mono" title={repo.url} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{repo.url}</span>
      </div>
      <div className="repo-links">
        <a href={href(repo.name, "files", `${repo.defaultBranch}@LATEST`)}>Files</a>
        <a href={href(repo.name, "history", repo.defaultBranch)}>History</a>
        <a href={href(repo.name, "reviews")}>Reviews</a>
        <a href={href(repo.name, "reviews", "new")}>New review</a>
      </div>
    </div>
  );
}

function RepoHeader({ repo, tab, branch }: { repo: RepoDetail; tab: string; branch: string }) {
  return (
    <>
      <div className="row">
        <h1 style={{ margin: 0 }}>
          <a href={href(repo.name)} style={{ color: "inherit" }}>{repo.name}</a>
        </h1>
        <span className="muted mono">{repo.url}</span>
      </div>
      <div className="tabs">
        <a className={tab === "files" ? "active" : ""} href={href(repo.name, "files", `${branch}@LATEST`)}>Files</a>
        <a className={tab === "history" ? "active" : ""} href={href(repo.name, "history", branch)}>History</a>
        <a className={tab === "reviews" ? "active" : ""} href={href(repo.name, "reviews")}>
          Reviews {repo.openReviews > 0 && <span className="badge open">{repo.openReviews}</span>}
        </a>
      </div>
    </>
  );
}

function BranchPicker({ repo, value, onChange }: { repo: RepoDetail; value: string; onChange: (b: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {repo.branches.map((b) => (
        <option key={b.name} value={b.name}>
          ⑂ {b.name}
        </option>
      ))}
    </select>
  );
}

export function RepoPage({ name, rest }: { name: string; rest: string[] }) {
  const { data: repo, error, reload } = useAsync(() => api.repo(name), [name]);
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "t" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setFinding(true);
      }
    };
    const onFind = () => setFinding(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("lorescope:find", onFind);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("lorescope:find", onFind);
    };
  }, []);
  if (error) return <div className="error">{error}</div>;
  if (!repo) return <div className="empty">Loading…</div>;
  const [tab = "files", ...args] = rest;
  const finderRev = tab === "files" && args[0] ? args[0] : `${repo.defaultBranch}@LATEST`;
  return (
    <>
      {finding && <FileFinder repo={repo.name} rev={finderRev} onClose={() => setFinding(false)} />}
      <RepoTabs repo={repo} tab={tab} args={args} reload={reload} />
    </>
  );
}

function RepoTabs({ repo, tab, args, reload }: { repo: RepoDetail; tab: string; args: string[]; reload: () => void }) {
  const branchOfRev = (rev: string) => rev.replace(/@.*$/, "");

  if (tab === "files") {
    const rev = args[0] ?? `${repo.defaultBranch}@LATEST`;
    const branch = rev.includes("@") ? branchOfRev(rev) : repo.defaultBranch;
    return (
      <>
        <RepoHeader repo={repo} tab="files" branch={branch} />
        <Files repo={repo} rev={rev} path={args.slice(1).join("/")} />
      </>
    );
  }
  if (tab === "history") {
    const branch = args[0] ?? repo.defaultBranch;
    return (
      <>
        <RepoHeader repo={repo} tab="history" branch={branch} />
        <History repo={repo} branch={branch} />
      </>
    );
  }
  if (tab === "revision") {
    return (
      <>
        <RepoHeader repo={repo} tab="history" branch={repo.defaultBranch} />
        <RevisionPage repo={repo} id={args[0]!} />
      </>
    );
  }
  if (tab === "reviews") {
    return (
      <>
        <RepoHeader repo={repo} tab="reviews" branch={repo.defaultBranch} />
        <ReviewsRouter repo={repo} args={args} onChange={reload} />
      </>
    );
  }
  return <div className="error">Unknown page</div>;
}


function Files({ repo, rev, path }: { repo: RepoDetail; rev: string; path: string }) {
  const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  // Paths with an extension are files; skip the directory lookup for them.
  const looksLikeFile = /\.[A-Za-z0-9]{1,10}$/.test(path.split("/").pop() ?? "");
  const listing = useAsync(
    () => (looksLikeFile ? Promise.resolve(null) : api.tree(repo.name, rev, path)),
    [repo.name, rev, path, looksLikeFile],
  );
  // Anything else that is not a directory is a file too (e.g. "Makefile").
  const isFile = looksLikeFile || (Boolean(path) && listing.error !== null);
  const branch = rev.includes("@") ? rev.replace(/@.*$/, "") : null;
  const crumbs = path ? path.split("/") : [];
  const [view, setViewState] = useState<"list" | "grid">(() => (localStorage.getItem("lorescope.view") === "grid" ? "grid" : "list"));
  const setView = (v: "list" | "grid") => {
    localStorage.setItem("lorescope.view", v);
    setViewState(v);
  };
  const hasVisuals = Boolean(listing.data?.some((e) => e.type === "file" && ["uasset", "image"].includes(previewKind(e.path))));
  // Thumbnails are read at a fixed revision so the server and browser can cache them.
  const pinnedRev = branch ? repo.branches.find((b) => b.name === branch)?.latest ?? rev : rev;

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        {branch && <BranchPicker repo={repo} value={branch} onChange={(b) => go(repo.name, "files", `${b}@LATEST`, path)} />}
        {!branch && <span className="badge">at {shortRev(rev)}</span>}
        <div className="crumbs">
          <a href={href(repo.name, "files", rev)}>{repo.name}</a>
          {crumbs.map((c, i) => (
            <span key={i} className="row" style={{ gap: 4 }}>
              <span className="sep">/</span>
              <a href={href(repo.name, "files", rev, ...crumbs.slice(0, i + 1))}>{c}</a>
            </span>
          ))}
        </div>
        <span className="spacer" />
        {!isFile && hasVisuals && (
          <span className="view-toggle" role="group" aria-label="View">
            <button className={view === "list" ? "active" : ""} onClick={() => setView("list")} title="List">☰ List</button>
            <button className={view === "grid" ? "active" : ""} onClick={() => setView("grid")} title="Thumbnails">▦ Thumbnails</button>
          </span>
        )}
        <button onClick={() => window.dispatchEvent(new Event("lorescope:find"))} title="Find a file by name">
          🔎 Go to file <kbd>t</kbd>
        </button>
      </div>
      {isFile ? (
        <FileView repo={repo} rev={rev} path={path} branch={branch} parentPath={parentPath} />
      ) : listing.error ? (
        <div className="error">{listing.error}</div>
      ) : !listing.data ? (
        <div className="empty">Loading…</div>
      ) : (
        <>
        {view === "grid" && hasVisuals ? (
          <div className="card">
            <div className="asset-grid">
              {path && (
                <a className="asset-tile" href={href(repo.name, "files", rev, parentPath)}>
                  <span className="tile-img">↩</span>
                  <span className="tile-name">..</span>
                </a>
              )}
              {listing.data.map((e) => (
                <a key={e.path} className="asset-tile" href={href(repo.name, "files", rev, e.path)} title={e.path}>
                  <TileImage repo={repo.name} rev={pinnedRev} entry={e} />
                  <span className="tile-name">{e.name}</span>
                  <span className="tile-meta">{e.type === "dir" ? "Folder" : formatBytes(e.size)}</span>
                </a>
              ))}
            </div>
          </div>
        ) : (
        <div className="card">
          <ul className="list">
            {path && (
              <li>
                <span className="icon">↩</span>
                <a href={href(repo.name, "files", rev, parentPath)}>..</a>
              </li>
            )}
            {listing.data.map((e) => (
              <li key={e.path}>
                <span className="icon">{changeIcon(e.path, e.type)}</span>
                <a className="grow" href={href(repo.name, "files", rev, e.path)}>{e.name}</a>
                <span className="muted">{formatBytes(e.size)}</span>
              </li>
            ))}
            {listing.data.length === 0 && <li className="muted">Empty</li>}
          </ul>
        </div>
        )}
        {listing.data.find((e) => /^readme\.md$/i.test(e.name)) && (
          <Readme repo={repo.name} rev={rev} path={listing.data.find((e) => /^readme\.md$/i.test(e.name))!.path} />
        )}
        </>
      )}
    </>
  );
}

function TileImage({ repo, rev, entry }: { repo: string; rev: string; entry: import("../../../shared/types").TreeEntry }) {
  const [failed, setFailed] = useState(false);
  const kind = entry.type === "dir" ? null : previewKind(entry.path);
  const src =
    kind === "uasset" ? api.thumbnailUrl(repo, rev, entry.path, true)
    : kind === "image" && !/\.tga$/i.test(entry.path) ? api.rawUrl(repo, rev, entry.path)
    : null;
  return (
    <span className="tile-img">
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        changeIcon(entry.path, entry.type)
      )}
    </span>
  );
}

function Readme({ repo, rev, path }: { repo: string; rev: string; path: string }) {
  const { data } = useAsync(async () => (await fetch(api.rawUrl(repo, rev, path))).text(), [repo, rev, path]);
  if (!data) return null;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><span className="icon">📖</span><b>{path.split("/").pop()}</b></div>
      <div className="card-body markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(data) }} />
    </div>
  );
}

function FileView({ repo, rev, path, branch }: { repo: RepoDetail; rev: string; path: string; branch: string | null; parentPath: string }) {
  const hist = useAsync(() => api.fileHistory(repo.name, path, branch ?? undefined), [repo.name, path, branch]);
  return (
    <div className="split">
      <div className="card">
        <div className="card-head">
          <span className="icon">{changeIcon(path)}</span>
          <b className="grow">{path.split("/").pop()}</b>
          <a href={api.rawUrl(repo.name, rev, path)} download={path.split("/").pop()}>Download</a>
        </div>
        <div className="card-body">
          <FilePreview repo={repo.name} rev={rev} path={path} />
        </div>
      </div>
      <div className="card">
        <div className="card-head"><b>File history</b></div>
        <ul className="list">
          {hist.data?.map((r) => (
            <li key={r.id} style={{ display: "block" }}>
              <a href={href(repo.name, "revision", r.id)}>{r.message.split("\n")[0]}</a>
              <div className="muted" style={{ fontSize: 12 }}>
                {r.author} · {timeAgo(r.timestamp)} · <a href={href(repo.name, "files", r.id, path)}>view</a>
              </div>
            </li>
          ))}
          {hist.error && <li className="muted">{hist.error}</li>}
        </ul>
      </div>
    </div>
  );
}

function History({ repo, branch }: { repo: RepoDetail; branch: string }) {
  const { data, error } = useAsync(() => api.history(repo.name, branch, 100), [repo.name, branch]);
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <BranchPicker repo={repo} value={branch} onChange={(b) => go(repo.name, "history", b)} />
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card">
        <ul className="list">
          {data?.map((r) => (
            <li key={r.id}>
              <div className="grow">
                <a href={href(repo.name, "revision", r.id)}>{r.message.split("\n")[0]}</a>
                <div className="muted" style={{ fontSize: 12 }}>
                  {r.author} · {timeAgo(r.timestamp)}
                </div>
              </div>
              {r.number !== null && <span className="badge">#{r.number}</span>}
              <a className="mono" href={href(repo.name, "files", r.id)} title="Browse files at this revision">{shortRev(r.id)}</a>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

type ReviewComment = import("../../../shared/types").ReviewComment;

export function ChangeList({
  repo, from, to, changes, commentsFor, onComment,
}: {
  repo: string; from: string; to: string; changes: FileChange[];
  commentsFor?: (path: string) => ReviewComment[];
  onComment?: (path: string, anchor: string, body: string) => Promise<void>;
}) {
  const [allOpen, setAllOpen] = useState(changes.length <= 8);
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<FileChange["kind"] | "all">("all");
  const counts = changes.reduce<Record<string, number>>((acc, c) => ((acc[c.kind] = (acc[c.kind] ?? 0) + 1), acc), {});
  const needle = filter.trim().toLowerCase();
  const shown = changes.filter(
    (c) => (kind === "all" || c.kind === kind) && (!needle || c.path.toLowerCase().includes(needle) || (c.oldPath ?? "").toLowerCase().includes(needle)),
  );
  // Opening hundreds of previews at once would read hundreds of files from Lore.
  const canExpandAll = shown.length <= 40;
  return (
    <>
      <div className="row change-toolbar" style={{ marginBottom: 8 }}>
        <b>{changes.length} file{changes.length === 1 ? "" : "s"} changed</b>
        {(["added", "modified", "deleted", "moved"] as const).filter((k) => counts[k]).map((k) => (
          <button key={k} className={`chip-button ${kind === k ? "active" : ""}`} onClick={() => setKind(kind === k ? "all" : k)}>
            <span className={`badge ${k}`}>{counts[k]} {k}</span>
          </button>
        ))}
        <span className="spacer" />
        {changes.length > 8 && (
          <input className="filter" placeholder="Filter files…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        )}
        <button disabled={!allOpen && !canExpandAll} title={canExpandAll ? "" : "Filter the list to 40 files or fewer to expand them all"} onClick={() => setAllOpen(!allOpen)}>
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
      </div>
      {shown.map((c) => (
        <ChangeItem
          key={`${c.path}-${allOpen}`}
          repo={repo}
          from={from}
          to={to}
          change={c}
          initiallyOpen={allOpen && canExpandAll}
          comments={commentsFor?.(c.path)}
          onComment={onComment ? (anchor, body) => onComment(c.path, anchor, body) : undefined}
        />
      ))}
      {shown.length === 0 && <div className="empty">No files match.</div>}
    </>
  );
}

function ChangeItem({
  repo, from, to, change: c, initiallyOpen, comments, onComment,
}: {
  repo: string; from: string; to: string; change: FileChange; initiallyOpen: boolean;
  comments?: ReviewComment[];
  onComment?: (anchor: string, body: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details className="card file-change" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="card-head">
        <span className="icon">{changeIcon(c.path)}</span>
        <span className="grow mono">{c.oldPath ? `${c.oldPath} → ${c.path}` : c.path}</span>
        {comments && comments.length > 0 && <span className="badge">💬 {comments.length}</span>}
        <span className={`badge ${c.kind}`}>{c.kind}</span>
      </summary>
      {open && (
        <div className="card-body">
          <ChangeViewer repo={repo} from={from} to={to} change={c} comments={comments} onComment={onComment} />
          {comments && previewKind(c.path) !== "text" && (
            <FileComments comments={comments} onComment={onComment ? (body) => onComment("", body) : undefined} />
          )}
        </div>
      )}
    </details>
  );
}

function FileComments({ comments, onComment }: { comments: import("../../../shared/types").ReviewComment[]; onComment?: (body: string) => Promise<void> }) {
  const [draft, setDraft] = useState("");
  let pin = 0;
  return (
    <div style={{ marginTop: 12 }}>
      {comments.map((c) => (
        <div className="comment" key={c.id}>
          <div className="meta">
            {c.anchor?.includes(",") && <span className="badge" style={{ marginRight: 6 }}>📍 {++pin}</span>}
            <b>{c.author}</b> · {timeAgo(c.createdAt)}
          </div>
          <p>{c.body}</p>
        </div>
      ))}
      {onComment && (
        <div className="row" style={{ marginTop: 8 }}>
          <input type="text" style={{ flex: 1, width: "auto" }} placeholder="Comment on this file" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button disabled={!draft.trim()} onClick={async () => { await onComment(draft); setDraft(""); }}>Comment</button>
        </div>
      )}
    </div>
  );
}

function RevisionPage({ repo, id }: { repo: RepoDetail; id: string }) {
  const { data, error } = useAsync(() => api.revision(repo.name, id), [repo.name, id]);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const r = data.revision;
  const parent = r.parents[0];
  return (
    <>
      <div className="card">
        <div className="card-body">
          <h2 style={{ marginTop: 0 }}>{r.message.split("\n")[0]}</h2>
          {r.message.includes("\n") && <pre className="muted">{r.message.split("\n").slice(1).join("\n").trim()}</pre>}
          <div className="row muted">
            <span>{r.author}</span>·<span>{timeAgo(r.timestamp)}</span>
            {r.branch && (<>·<span>⑂ {r.branch}{r.number !== null ? ` #${r.number}` : ""}</span></>)}
            ·<code>{r.id}</code>
            <a href={href(repo.name, "files", r.id)}>Browse files</a>
          </div>
        </div>
      </div>
      <h2>Changes</h2>
      {parent ? (
        <ChangeList repo={repo.name} from={parent} to={r.id} changes={data.changes} />
      ) : (
        <ChangeList repo={repo.name} from={r.id} to={r.id} changes={data.changes} />
      )}
    </>
  );
}

export { currentUser };

import { Fragment, useMemo, useState } from "react";
import hljs from "highlight.js/lib/common";
import { api, type Hunk } from "../api";
import { useAsync } from "../lib/router";
import { extensionOf } from "../../../shared/preview";
import type { ReviewComment } from "../../../shared/types";
import { CommentBox, CommentCard } from "./Comment";

const LANG: Record<string, string> = {
  h: "cpp", hpp: "cpp", hh: "cpp", inl: "cpp", cc: "cpp", cxx: "cpp", usf: "cpp", ush: "cpp", hlsl: "cpp", glsl: "cpp",
  uproject: "json", uplugin: "json", ini: "ini", cfg: "ini", md: "markdown", yml: "yaml", ps1: "powershell", bat: "dos",
};

function highlightLines(text: string, path: string): string[] {
  const ext = extensionOf(path);
  const lang = LANG[ext] ?? ext;
  let html: string;
  try {
    html = hljs.getLanguage(lang) ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value : escape(text);
  } catch {
    html = escape(text);
  }
  // Re-open spans that cross line breaks so each line is valid HTML on its own.
  const out: string[] = [];
  let open: string[] = [];
  for (const line of html.split("\n")) {
    const prefix = open.join("");
    const tags = line.match(/<span[^>]*>|<\/span>/g) ?? [];
    for (const t of tags) {
      if (t === "</span>") open.pop();
      else open.push(t);
    }
    out.push(prefix + line + "</span>".repeat(open.length));
  }
  return out;
}

function escape(s: string) {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
}

export function TextView({ url, path }: { url: string; path: string }) {
  const { data, error } = useAsync(async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`could not load file (${res.status})`);
    return res.text();
  }, [url]);
  const lines = useMemo(() => (data === null ? [] : highlightLines(data, path)), [data, path]);
  if (error) return <div className="error">{error}</div>;
  if (data === null) return <div className="empty">Loading…</div>;
  return (
    <div className="code">
      <table>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="ln">{i + 1}</td>
              <td className="txt" dangerouslySetInnerHTML={{ __html: l || " " }} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TextDiff({
  repo, from, to, path, oldPath, comments = [], onComment,
}: {
  repo: string; from: string; to: string; path: string; oldPath?: string;
  comments?: ReviewComment[];
  onComment?: (line: number, body: string) => Promise<void>;
}) {
  const { data, error } = useAsync(() => api.textDiff(repo, from, to, path, oldPath), [repo, from, to, path, oldPath]);
  const [draftLine, setDraftLine] = useState<number | null>(null);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="empty">Loading diff…</div>;
  if (data.tooLarge) return <div className="empty">File too large to diff in the browser.</div>;
  if (!data.hunks.length) return <div className="empty">No text changes.</div>;

  const byLine = new Map<number, ReviewComment[]>();
  for (const c of comments) {
    const n = Number(c.anchor?.replace(/^L/, ""));
    if (Number.isFinite(n)) byLine.set(n, [...(byLine.get(n) ?? []), c]);
  }

  const rows: React.ReactNode[] = [];
  const shownLines = new Set<number>();
  data.hunks.forEach((h: Hunk, hi) => {
    rows.push(
      <tr className="hunk" key={`h${hi}`}>
        <td className="ln" />
        <td className="ln" />
        <td className="txt">@@ -{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@</td>
      </tr>,
    );
    let o = h.oldStart;
    let n = h.newStart;
    h.lines.forEach((line, li) => {
      if (line.startsWith("\\")) return;
      const t = line[0];
      const cls = t === "+" ? "add" : t === "-" ? "del" : "";
      const oldNo = t === "+" ? "" : o++;
      const newNo = t === "-" ? "" : n++;
      const lineNo = typeof newNo === "number" ? newNo : null;
      const thread = lineNo !== null ? byLine.get(lineNo) : undefined;
      if (thread) shownLines.add(lineNo!);
      rows.push(
        <tr key={`${hi}-${li}`} className={`${cls} ${thread ? "commented" : ""}`}>
          <td className="ln">{oldNo}</td>
          <td className="ln" title={onComment && lineNo ? "Comment on this line" : undefined} onClick={() => onComment && lineNo && setDraftLine(lineNo)}>
            {newNo}
          </td>
          <td className="txt">{line}</td>
        </tr>,
      );
      if (lineNo !== null && (thread || draftLine === lineNo)) {
        rows.push(
          <tr className="comment-row" key={`c${hi}-${li}`}>
            <td colSpan={3}>
              {thread?.map((c) => <CommentCard key={c.id} c={c} />)}
              {draftLine === lineNo && onComment && (
                <CommentBox
                  autoFocus
                  placeholder={`Comment on line ${lineNo}`}
                  onSubmit={async (body) => {
                    await onComment(lineNo, body);
                    setDraftLine(null);
                  }}
                  onCancel={() => setDraftLine(null)}
                />
              )}
            </td>
          </tr>,
        );
      }
    });
  });
  return (
    <div className="code">
      <table>
        <tbody>{rows.map((r, i) => <Fragment key={i}>{r}</Fragment>)}</tbody>
      </table>
      {(() => {
        // The branch moved on and a commented line is no longer part of the diff: keep the comment visible.
        const lost = comments.filter((c) => {
          const n = Number(c.anchor?.replace(/^L/, ""));
          return Number.isFinite(n) && n > 0 && !shownLines.has(n);
        });
        if (!lost.length) return null;
        return (
          <div className="lost-comments">
            <div className="muted">Comments on lines that are no longer in this diff:</div>
            {lost.map((c) => <CommentCard key={c.id} c={c} label={<span className="badge" style={{ marginRight: 6 }}>{c.anchor}</span>} />)}
          </div>
        );
      })()}
    </div>
  );
}

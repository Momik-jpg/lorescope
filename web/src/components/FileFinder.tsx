import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { go, useAsync } from "../lib/router";
import { changeIcon } from "./Preview";

/** Every word of the query must appear in the path; words in the file name count more. */
export function wordScore(path: string, query: string): { score: number; hits: number[] } | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const p = path.toLowerCase();
  const nameStart = p.lastIndexOf("/") + 1;
  const hits: number[] = [];
  let score = 0;
  for (const w of words) {
    const inName = p.indexOf(w, nameStart);
    const at = inName >= 0 ? inName : p.lastIndexOf(w);
    if (at < 0) return null;
    score += inName >= 0 ? 10 : 3;
    if (at === nameStart || /[/_\-.]/.test(p[at - 1] ?? "")) score += 2;
    for (let i = 0; i < w.length; i++) hits.push(at + i);
  }
  return { score: score - path.length / 100, hits };
}

/** Scores a path against a query: characters must appear in order; file-name hits and runs score higher. */
export function fuzzyScore(path: string, query: string): { score: number; hits: number[] } | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return { score: 0, hits: [] };
  const p = path.toLowerCase();
  const nameStart = p.lastIndexOf("/") + 1;
  // Prefer a match that starts inside the file name.
  const tryFrom = (start: number) => {
    const hits: number[] = [];
    let i = start;
    for (const ch of q) {
      i = p.indexOf(ch, i);
      if (i < 0) return null;
      hits.push(i);
      i++;
    }
    return hits;
  };
  const hits = tryFrom(nameStart) ?? tryFrom(0);
  if (!hits) return null;
  let score = 0;
  for (let k = 0; k < hits.length; k++) {
    const h = hits[k]!;
    if (h >= nameStart) score += 2;
    if (k > 0 && hits[k - 1] === h - 1) score += 3;
    if (h === nameStart || p[h - 1] === "/" || p[h - 1] === "_" || p[h - 1] === "-" || p[h - 1] === ".") score += 2;
  }
  score -= path.length / 100;
  return { score, hits };
}

function Highlighted({ text, hits }: { text: string; hits: number[] }) {
  const set = new Set(hits);
  const parts: React.ReactNode[] = [];
  let buf = "";
  let mark = false;
  const flush = (key: number) => {
    if (buf) parts.push(mark ? <mark key={key}>{buf}</mark> : <span key={key}>{buf}</span>);
    buf = "";
  };
  for (let i = 0; i < text.length; i++) {
    const m = set.has(i);
    if (m !== mark) {
      flush(i);
      mark = m;
    }
    buf += text[i];
  }
  flush(text.length);
  return <>{parts}</>;
}

export function FileFinder({ repo, rev, onClose }: { repo: string; rev: string; onClose: () => void }) {
  const files = useAsync(() => api.files(repo, rev), [repo, rev]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const results = useMemo(() => {
    if (!files.data) return [];
    let scored: Array<{ path: string; score: number; hits: number[] }> = [];
    for (const path of files.data) {
      const m = wordScore(path, query);
      if (m) scored.push({ path, ...m });
    }
    // No path contains every word: fall back to matching the letters in order.
    if (!scored.length || !query.trim()) {
      scored = [];
      for (const path of files.data) {
        const m = fuzzyScore(path, query);
        if (m) scored.push({ path, ...m });
      }
    }
    if (query) scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 60);
  }, [files.data, query]);

  const open = (path: string) => {
    onClose();
    go(repo, "files", rev, path);
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="finder" role="dialog" aria-label="Go to file" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          placeholder="Go to file… (try “meteor bp” or “.cpp”)"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && results[active]) open(results[active].path);
          }}
        />
        <ul>
          {files.error && <li className="muted">{files.error}</li>}
          {!files.data && !files.error && <li className="muted">Loading file list…</li>}
          {files.data && results.length === 0 && <li className="muted">No file matches “{query}”.</li>}
          {results.map((r, i) => (
            <li
              key={r.path}
              className={i === active ? "active" : ""}
              onMouseEnter={() => setActive(i)}
              onClick={() => open(r.path)}
              ref={i === active ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
            >
              <span className="icon">{changeIcon(r.path)}</span>
              <span className="grow"><Highlighted text={r.path} hits={r.hits} /></span>
            </li>
          ))}
        </ul>
        <div className="finder-foot">
          <span><kbd>↑</kbd> <kbd>↓</kbd> choose</span>
          <span><kbd>Enter</kbd> open</span>
          <span><kbd>Esc</kbd> close</span>
          {files.data && <span className="spacer" />}
          {files.data && <span>{files.data.length} files</span>}
        </div>
      </div>
    </div>
  );
}

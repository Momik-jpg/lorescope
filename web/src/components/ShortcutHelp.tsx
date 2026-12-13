import { useEffect, useState } from "react";

const SHORTCUTS: Array<[string[], string]> = [
  [["t"], "Go to file (in a repository)"],
  [["j", "k"], "Next / previous file in a review or revision"],
  [["v"], "Mark the current review file as viewed"],
  [["Ctrl", "Enter"], "Send a comment"],
  [["Esc"], "Close a dialog or cancel a comment"],
  [["?"], "Show this list"],
];

/** Press ? anywhere (outside text fields) to see the keyboard shortcuts. */
export function ShortcutHelp() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "?") setOpen((o) => !o);
      else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!open) return null;
  return (
    <div className="overlay" onClick={() => setOpen(false)}>
      <div className="finder shortcut-help" role="dialog" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <b>Keyboard shortcuts</b>
          <span className="spacer" />
          <button className="icon-button" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
        </div>
        <table>
          <tbody>
            {SHORTCUTS.map(([keys, what]) => (
              <tr key={what}>
                <td>{keys.map((k, i) => <span key={k}>{i > 0 && (keys[0] === "Ctrl" ? " + " : " / ")}<kbd>{k}</kbd></span>)}</td>
                <td>{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

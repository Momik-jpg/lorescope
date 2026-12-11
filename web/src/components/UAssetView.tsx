import { useState, type ReactNode } from "react";
import { api, type UAssetDiffResponse, type UAssetFull, type UAssetSummary } from "../api";
import { useAsync } from "../lib/router";

function Chips({ items, cls }: { items: string[]; cls?: string }) {
  if (!items.length) return <span className="muted">none</span>;
  return (
    <div className="chips">
      {items.map((i) => (
        <span key={i} className={`chip ${cls ?? ""}`}>{i}</span>
      ))}
    </div>
  );
}

function Summary({ s }: { s: UAssetSummary | UAssetFull }) {
  const bp = s.blueprint;
  return (
    <dl className="kv">
      <dt>Asset type</dt>
      <dd><b>{s.assetClass}</b></dd>
      {s.packageName && (<><dt>Package</dt><dd className="mono">{s.packageName}</dd></>)}
      <dt>Saved with</dt>
      <dd>{s.engineVersion ? `Unreal Engine ${s.engineVersion}` : <span className="muted">unknown</span>}</dd>
      {bp && (
        <>
          <dt>Parent class</dt>
          <dd className="mono">{bp.parentClass ?? "—"}</dd>
          <dt>Graphs</dt>
          <dd>
            <Chips items={Object.entries(bp.graphNodeCounts).map(([g, n]) => `${g} · ${n} node${n === 1 ? "" : "s"}`).concat(bp.graphs.filter((g) => !(g in bp.graphNodeCounts)))} />
          </dd>
          <dt>Functions</dt>
          <dd><Chips items={bp.functions} /></dd>
          <dt>Components</dt>
          <dd><Chips items={bp.components} /></dd>
        </>
      )}
    </dl>
  );
}

export function UAssetView({ repo, rev, path }: { repo: string; rev: string; path: string }) {
  const { data, error } = useAsync(() => api.uasset(repo, rev, path), [repo, rev, path]);
  const [showNames, setShowNames] = useState(false);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="empty">Reading package header…</div>;
  const bp = data.blueprint;
  const nodes = bp ? Object.entries(bp.nodeCounts).sort((a, b) => b[1] - a[1]) : [];
  const max = Math.max(1, ...nodes.map(([, n]) => n));
  return (
    <div>
      <div className="asset-head">
        {data.thumbnail && (
          <figure className="thumb">
            <img src={api.thumbnailUrl(repo, rev, path)} alt={`Editor thumbnail of ${data.thumbnail.objectName}`} width={192} height={192} />
            <figcaption>Editor thumbnail</figcaption>
          </figure>
        )}
        <Summary s={data} />
      </div>
      {nodes.length > 0 && (
        <>
          <h3>Blueprint nodes</h3>
          <div className="bars">
            {nodes.map(([node, n]) => (
              <Bar key={node} label={node.replace(/^K2Node_/, "")} value={n} max={max} />
            ))}
          </div>
        </>
      )}
      <h3>Exports ({data.exports.length})</h3>
      <div className="chips">
        {data.exports.slice(0, 200).map((e, i) => (
          <span className="chip" key={i} title={e.className}>{e.objectName}<span className="muted"> : {e.className}</span></span>
        ))}
      </div>
      <h3>Dependencies ({data.imports.filter((i) => i.className === "Package").length} packages)</h3>
      <Chips items={[...new Set(data.imports.filter((i) => i.className === "Package").map((i) => i.objectName))]} />
      <p>
        <button onClick={() => setShowNames(!showNames)}>{showNames ? "Hide" : "Show"} name table ({data.nameCount})</button>
      </p>
      {showNames && <Chips items={data.names} />}
      {data.warnings.length > 0 && <p className="muted">Notes: {data.warnings.join("; ")}</p>}
    </div>
  );
}

function Bar({ label, value, max, before }: { label: string; value: number; max: number; before?: number }) {
  return (
    <>
      <span className="mono bar-label" title={label}>{label}</span>
      <div className="bar">
        {before !== undefined && <i style={{ width: `${(before / max) * 100}%`, height: "50%" }} />}
        <i className={before !== undefined ? "after" : ""} style={{ width: `${(value / max) * 100}%` }} />
      </div>
      <span className="mono">{before !== undefined ? `${before} → ${value}` : value}</span>
    </>
  );
}

function AddRemove({ title, d }: { title: string; d: { added: string[]; removed: string[] } }) {
  if (!d.added.length && !d.removed.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <div className="chips">
        {d.added.map((x) => <span key={`+${x}`} className="chip add">+ {x}</span>)}
        {d.removed.map((x) => <span key={`-${x}`} className="chip del">{x}</span>)}
      </div>
    </>
  );
}

export function UAssetDiffView({
  repo, from, to, path, oldPath, thumbs,
}: {
  repo: string;
  from: string;
  to: string;
  path: string;
  oldPath?: string;
  /** Renders a before/after comparison of the two editor thumbnails. */
  thumbs?: (before: string, after: string) => ReactNode;
}) {
  const { data, error } = useAsync<UAssetDiffResponse>(() => api.uassetDiff(repo, from, to, path, oldPath), [repo, from, to, path, oldPath]);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="empty">Comparing package headers…</div>;
  const { diff, before, after } = data;
  const bp = diff.blueprint;
  const nothing =
    !diff.assetClassChanged && !diff.engineVersionChanged && !diff.exports.added.length && !diff.exports.removed.length &&
    !diff.imports.added.length && !diff.imports.removed.length;
  const graphMax = Math.max(1, ...(bp?.graphNodeCounts ?? []).flatMap((g) => [g.from, g.to]));
  const bothThumbs = before?.thumbnail && after?.thumbnail;
  return (
    <div>
      {bothThumbs && thumbs && (
        <div style={{ marginBottom: 16, maxWidth: 760 }}>
          {thumbs(api.thumbnailUrl(repo, from, oldPath ?? path), api.thumbnailUrl(repo, to, path))}
        </div>
      )}
      {after && <Summary s={after} />}
      {!after && before && <Summary s={before} />}
      {before && after && diff.engineVersionChanged && (
        <p>Engine version: <code>{diff.engineVersionChanged.from ?? "?"}</code> → <code>{diff.engineVersionChanged.to ?? "?"}</code></p>
      )}
      {before && after && diff.assetClassChanged && (
        <p>Asset type changed: <code>{diff.assetClassChanged.from}</code> → <code>{diff.assetClassChanged.to}</code></p>
      )}
      {before && after && bp && (
        <>
          {bp.parentClassChanged && (
            <p>Parent class: <code>{bp.parentClassChanged.from ?? "—"}</code> → <code>{bp.parentClassChanged.to ?? "—"}</code></p>
          )}
          {bp.graphNodeCounts.length > 0 && (
            <>
              <h3>Nodes per graph</h3>
              <div className="bars">
                {bp.graphNodeCounts.map((g) => (
                  <Bar key={g.graph} label={g.graph} value={g.to} before={g.from} max={graphMax} />
                ))}
              </div>
            </>
          )}
          <AddRemove title="Functions" d={bp.functions} />
          <AddRemove title="Graphs" d={bp.graphs} />
          <AddRemove title="Components" d={bp.components} />
          {bp.nodeCounts.length > 0 && (
            <>
              <h3>Node types</h3>
              <div className="chips">
                {bp.nodeCounts.map((n) => (
                  <span key={n.node} className={`chip ${n.to > n.from ? "add" : ""}`}>
                    {n.node.replace(/^K2Node_/, "")} {n.to - n.from > 0 ? "+" : ""}{n.to - n.from}
                  </span>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {before && after && !bp && <AddRemove title="Objects" d={diff.exports} />}
      {before && after && <AddRemove title="Dependencies" d={{ added: diff.imports.added.filter((x) => x.startsWith("Package ")), removed: diff.imports.removed.filter((x) => x.startsWith("Package ")) }} />}
      {before && after && nothing && !bp && <p className="muted">The package header is identical; only serialized property data changed.</p>}
    </div>
  );
}

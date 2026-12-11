import { useEffect, useRef, useState } from "react";
import { loadImage } from "../lib/tga";

type Mode = "side" | "swipe" | "onion" | "diff";

export interface Pin {
  id: number;
  x: number;
  y: number;
  label: string;
  title: string;
}

function useBitmap(url: string | null) {
  const [state, setState] = useState<{ bmp: ImageBitmap | null; error: string | null }>({ bmp: null, error: null });
  useEffect(() => {
    if (!url) return setState({ bmp: null, error: null });
    let live = true;
    loadImage(url).then(
      (bmp) => live && setState({ bmp, error: null }),
      (e: Error) => live && setState({ bmp: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [url]);
  return state;
}

function Canvas({ bmp, width, height, draw, style }: { bmp: ImageBitmap | null; width: number; height: number; draw?: (ctx: CanvasRenderingContext2D) => void; style?: React.CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, width, height);
    if (draw) draw(ctx);
    else if (bmp) ctx.drawImage(bmp, 0, 0);
  }, [bmp, width, height, draw]);
  return <canvas ref={ref} width={width} height={height} style={{ width: Math.min(width * scaleFor(width), 900), ...style }} />;
}

/** Small textures are shown enlarged so texels are visible. */
function scaleFor(w: number) {
  return w < 256 ? 3 : w < 512 ? 2 : 1;
}

function diffStats(a: ImageBitmap, b: ImageBitmap) {
  const w = Math.max(a.width, b.width);
  const h = Math.max(a.height, b.height);
  const ca = new OffscreenCanvas(w, h).getContext("2d")!;
  const cb = new OffscreenCanvas(w, h).getContext("2d")!;
  ca.drawImage(a, 0, 0);
  cb.drawImage(b, 0, 0);
  const da = ca.getImageData(0, 0, w, h).data;
  const db = cb.getImageData(0, 0, w, h).data;
  const out = new ImageData(w, h);
  let changed = 0;
  for (let i = 0; i < da.length; i += 4) {
    const d = Math.abs(da[i]! - db[i]!) + Math.abs(da[i + 1]! - db[i + 1]!) + Math.abs(da[i + 2]! - db[i + 2]!) + Math.abs(da[i + 3]! - db[i + 3]!);
    if (d > 8) {
      changed++;
      const v = Math.min(255, 80 + d);
      out.data[i] = v;
      out.data[i + 1] = Math.round(v * 0.35);
      out.data[i + 2] = Math.round(v * 0.9);
      out.data[i + 3] = 255;
    } else {
      // Unchanged pixels: dimmed greyscale of the new image for orientation.
      const g = (db[i]! + db[i + 1]! + db[i + 2]!) / 3;
      out.data[i] = out.data[i + 1] = out.data[i + 2] = g * 0.25;
      out.data[i + 3] = 255;
    }
  }
  return { image: out, changed, total: w * h, w, h };
}

export function ImageCompare({
  before,
  after,
  pins = [],
  onPick,
}: {
  before: string | null;
  after: string | null;
  pins?: Pin[];
  /** Called with relative coordinates (0..1) when the user clicks the new image. */
  onPick?: (x: number, y: number) => void;
}) {
  const a = useBitmap(before);
  const b = useBitmap(after);
  const both = Boolean(before && after);
  const [mode, setMode] = useState<Mode>(both ? "side" : "side");
  const [split, setSplit] = useState(0.5);
  const [opacity, setOpacity] = useState(0.5);
  const [stats, setStats] = useState<ReturnType<typeof diffStats> | null>(null);

  useEffect(() => {
    if (a.bmp && b.bmp) setStats(diffStats(a.bmp, b.bmp));
    else setStats(null);
  }, [a.bmp, b.bmp]);

  const error = a.error ?? b.error;
  if (error) return <div className="error">{error}</div>;

  const single = b.bmp ?? a.bmp;
  const w = Math.max(a.bmp?.width ?? 0, b.bmp?.width ?? 0);
  const h = Math.max(a.bmp?.height ?? 0, b.bmp?.height ?? 0);
  if (!single) return <div className="empty">Loading image…</div>;

  const pinLayer = (
    <>
      {pins.map((p) => (
        <div key={p.id} className="pin" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} title={p.title}>
          {p.label}
        </div>
      ))}
    </>
  );

  const clickable = (child: React.ReactNode) => (
    <div
      style={{ position: "relative", display: "inline-block", cursor: onPick ? "crosshair" : undefined }}
      onClick={(e) => {
        if (!onPick) return;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        onPick((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      }}
    >
      {child}
      {pinLayer}
    </div>
  );

  const dims = (bmp: ImageBitmap | null) => (bmp ? `${bmp.width}×${bmp.height}` : "—");

  return (
    <div>
      {both && (
        <div className="row" style={{ marginBottom: 10 }}>
          <div className="img-modes">
            {(["side", "swipe", "onion", "diff"] as Mode[]).map((m) => (
              <button key={m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
                {{ side: "Side by side", swipe: "Swipe", onion: "Onion skin", diff: "Difference" }[m]}
              </button>
            ))}
          </div>
          {mode === "swipe" && <input type="range" min={0} max={1} step={0.001} value={split} onChange={(e) => setSplit(Number(e.target.value))} />}
          {mode === "onion" && <input type="range" min={0} max={1} step={0.01} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />}
          {onPick && <span className="muted">Click the new image to pin a comment.</span>}
        </div>
      )}

      {!both && <div className="img-stage">{clickable(<Canvas bmp={single} width={single.width} height={single.height} />)}</div>}

      {both && mode === "side" && (
        <div className="side-by-side">
          <div>
            <div className="side-label">Before · {dims(a.bmp)}</div>
            <div className="img-stage"><Canvas bmp={a.bmp} width={a.bmp?.width ?? 1} height={a.bmp?.height ?? 1} /></div>
          </div>
          <div>
            <div className="side-label">After · {dims(b.bmp)}</div>
            <div className="img-stage">{clickable(<Canvas bmp={b.bmp} width={b.bmp?.width ?? 1} height={b.bmp?.height ?? 1} />)}</div>
          </div>
        </div>
      )}

      {both && mode === "swipe" && (
        <div className="img-stage">
          {clickable(
            <div className="swipe-wrap">
              <Canvas bmp={a.bmp} width={w} height={h} />
              <div className="after" style={{ clipPath: `inset(0 0 0 ${split * 100}%)` }}>
                <Canvas bmp={b.bmp} width={w} height={h} />
              </div>
              <div className="swipe-handle" style={{ left: `${split * 100}%` }} />
            </div>,
          )}
        </div>
      )}

      {both && mode === "onion" && (
        <div className="img-stage">
          {clickable(
            <div className="swipe-wrap">
              <Canvas bmp={a.bmp} width={w} height={h} />
              <div className="after" style={{ opacity }}>
                <Canvas bmp={b.bmp} width={w} height={h} />
              </div>
            </div>,
          )}
        </div>
      )}

      {both && mode === "diff" && stats && (
        <div className="img-stage">
          {clickable(<Canvas bmp={null} width={stats.w} height={stats.h} draw={(ctx) => ctx.putImageData(stats.image, 0, 0)} />)}
        </div>
      )}

      <div className="stats">
        <div className="stat"><span className="muted">Before</span><b>{dims(a.bmp)}</b></div>
        <div className="stat"><span className="muted">After</span><b>{dims(b.bmp)}</b></div>
        {stats && (
          <div className="stat">
            <span className="muted">Pixels changed</span>
            <b className={stats.changed ? "delta-up" : ""}>{((stats.changed / stats.total) * 100).toFixed(1)}%</b>
          </div>
        )}
      </div>
    </div>
  );
}

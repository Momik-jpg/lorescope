import { useEffect, useState } from "react";

/** Tiny hash router: routes look like #/repo/files/main@LATEST/Content/Textures */
export function useRoute(): string[] {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash
    .replace(/^#\/?/, "")
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));
}

export function href(...parts: Array<string | number>): string {
  return `#/${parts
    .flatMap((p) => String(p).split("/"))
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/")}`;
}

export function go(...parts: Array<string | number>) {
  window.location.hash = href(...parts);
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const key = JSON.stringify(deps);
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null; loading: boolean }>({ key, data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    // A reload keeps showing the old data; new inputs never show data that belongs to the old ones.
    setState((s) => (s.key === key ? { ...s, loading: true, error: null } : { key, data: null, error: null, loading: true }));
    fn().then(
      (data) => live && setState({ key, data, error: null, loading: false }),
      (e: Error) => live && setState({ key, data: null, error: e.message, loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  const current = state.key === key ? state : { data: null, error: null, loading: true };
  return { data: current.data, error: current.error, loading: current.loading, reload: () => setTick((t) => t + 1) };
}

export function shortRev(id: string) {
  return /^[0-9a-f]{16,}$/i.test(id) ? id.slice(0, 10) : id;
}

export function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  const units: Array<[number, string]> = [[60, "minute"], [3600, "hour"], [86400, "day"], [2592000, "month"], [31536000, "year"]];
  let out = "";
  for (const [secs, name] of units) {
    if (s >= secs) {
      const n = Math.floor(s / secs);
      out = `${n} ${name}${n === 1 ? "" : "s"} ago`;
    }
  }
  return out;
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

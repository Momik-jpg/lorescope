import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";

export interface ModelStats {
  meshes: number;
  vertices: number;
  triangles: number;
  materials: number;
  size: [number, number, number];
}

/** Rewrite relative references (textures, .bin buffers) to the raw-file endpoint at the same revision. */
function managerFor(rawUrl: string): THREE.LoadingManager {
  const manager = new THREE.LoadingManager();
  const u = new URL(rawUrl, window.location.href);
  const path = u.searchParams.get("path") ?? "";
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  manager.setURLModifier((url) => {
    if (url.includes("/api/repos/")) return url;
    if (/^(data:|blob:|https?:)/.test(url) && !url.startsWith(window.location.origin)) return url;
    const rel = url.replace(window.location.origin, "").replace(/^\/+/, "");
    const next = new URL(u.toString());
    next.searchParams.set("path", normalize(dir + decodeURIComponent(rel)));
    return next.toString();
  });
  return manager;
}

function normalize(p: string) {
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

async function loadModel(url: string, path: string): Promise<THREE.Object3D> {
  const ext = path.split(".").pop()!.toLowerCase();
  const manager = managerFor(url);
  if (ext === "gltf" || ext === "glb") return (await new GLTFLoader(manager).loadAsync(url)).scene;
  if (ext === "obj") return new OBJLoader(manager).loadAsync(url);
  if (ext === "fbx") return new FBXLoader(manager).loadAsync(url);
  if (ext === "stl") {
    const geo = await new STLLoader(manager).loadAsync(url);
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xb8c0cc, roughness: 0.6 }));
  }
  throw new Error(`unsupported model format .${ext}`);
}

function statsOf(obj: THREE.Object3D): ModelStats {
  let meshes = 0, vertices = 0, triangles = 0;
  const materials = new Set<string>();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute("position");
    vertices += pos?.count ?? 0;
    triangles += g.index ? g.index.count / 3 : (pos?.count ?? 0) / 3;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) materials.add(mat.uuid);
  });
  const box = new THREE.Box3().setFromObject(obj);
  const s = box.getSize(new THREE.Vector3());
  return { meshes, vertices, triangles: Math.round(triangles), materials: materials.size, size: [s.x, s.y, s.z] };
}

/** Shared camera state so two viewers orbit together. */
export class CameraLink {
  listeners = new Set<(pos: THREE.Vector3, target: THREE.Vector3) => void>();
  emit(from: unknown, pos: THREE.Vector3, target: THREE.Vector3) {
    for (const l of this.listeners) if (l !== from) l(pos, target);
  }
}

export function ModelViewer({ url, path, link, onStats, wireframe }: { url: string; path: string; link?: CameraLink; onStats?: (s: ModelStats) => void; wireframe?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const wireRef = useRef(wireframe);
  wireRef.current = wireframe;
  const sceneRef = useRef<THREE.Scene | null>(null);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.01, 10000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(3, 5, 4);
    scene.add(sun);
    const grid = new THREE.GridHelper(10, 20, 0x445066, 0x2a3140);
    scene.add(grid);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    let syncing = false;
    const listener = (pos: THREE.Vector3, target: THREE.Vector3) => {
      syncing = true;
      camera.position.copy(pos);
      controls.target.copy(target);
      controls.update();
      syncing = false;
    };
    link?.listeners.add(listener);
    controls.addEventListener("change", () => {
      if (!syncing) link?.emit(listener, camera.position, controls.target);
    });

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
    const ro = new ResizeObserver(() => {
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);

    let live = true;
    loadModel(url, path).then(
      (obj) => {
        if (!live) return;
        scene.add(obj);
        const box = new THREE.Box3().setFromObject(obj);
        const size = box.getSize(new THREE.Vector3()).length() || 1;
        const center = box.getCenter(new THREE.Vector3());
        grid.scale.setScalar(size / 5);
        grid.position.y = box.min.y;
        camera.position.copy(center).add(new THREE.Vector3(size * 0.9, size * 0.6, size * 0.9));
        camera.near = size / 1000;
        camera.far = size * 100;
        camera.updateProjectionMatrix();
        controls.target.copy(center);
        controls.update();
        onStats?.(statsOf(obj));
      },
      (e: Error) => live && setError(e.message),
    );

    return () => {
      live = false;
      cancelAnimationFrame(frame);
      ro.disconnect();
      link?.listeners.delete(listener);
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, path]);

  useEffect(() => {
    sceneRef.current?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) (mat as THREE.MeshStandardMaterial).wireframe = Boolean(wireframe);
    });
  }, [wireframe]);

  return (
    <div className="model-view" ref={host}>
      {error && <div className="error" style={{ position: "absolute", inset: 10 }}>{error}</div>}
      <div className="hint">Drag to orbit · scroll to zoom</div>
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString();
const fmtSize = (s: [number, number, number]) => s.map((v) => v.toFixed(2)).join(" × ");

export function ModelCompare({ before, after, path }: { before: string | null; after: string | null; path: string }) {
  const [link] = useState(() => new CameraLink());
  const [a, setA] = useState<ModelStats | null>(null);
  const [b, setB] = useState<ModelStats | null>(null);
  const [wire, setWire] = useState(false);
  const rows: Array<[string, (s: ModelStats) => string, (s: ModelStats) => number]> = [
    ["Meshes", (s) => fmt(s.meshes), (s) => s.meshes],
    ["Vertices", (s) => fmt(s.vertices), (s) => s.vertices],
    ["Triangles", (s) => fmt(s.triangles), (s) => s.triangles],
    ["Materials", (s) => fmt(s.materials), (s) => s.materials],
    ["Bounds", (s) => fmtSize(s.size), (s) => s.size[0] * s.size[1] * s.size[2]],
  ];
  return (
    <div>
      <div className="row" style={{ marginBottom: 10 }}>
        <label className="row"><input type="checkbox" checked={wire} onChange={(e) => setWire(e.target.checked)} /> Wireframe</label>
        {before && after && <span className="muted">Both views orbit together.</span>}
      </div>
      <div className={before && after ? "side-by-side" : ""}>
        {before && (
          <div>
            {after && <div className="side-label">Before</div>}
            <ModelViewer url={before} path={path} link={link} onStats={setA} wireframe={wire} />
          </div>
        )}
        {after && (
          <div>
            {before && <div className="side-label">After</div>}
            <ModelViewer url={after} path={path} link={link} onStats={setB} wireframe={wire} />
          </div>
        )}
      </div>
      {(a || b) && (
        <div className="stats">
          {rows.map(([label, show, num]) => {
            const changed = a && b && num(a) !== num(b);
            return (
              <div className="stat" key={label}>
                <span className="muted">{label}</span>
                <b className={changed ? "delta-up" : ""}>
                  {a && b ? (changed ? `${show(a)} → ${show(b)}` : show(b)) : show((a ?? b)!)}
                </b>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

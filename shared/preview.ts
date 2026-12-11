import type { PreviewKind } from "./types.js";

const EXT: Record<string, PreviewKind> = {};
const add = (kind: PreviewKind, exts: string[]) => exts.forEach((e) => (EXT[e] = kind));
add("image", ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "tga"]);
add("model", ["gltf", "glb", "obj", "fbx", "stl"]);
add("uasset", ["uasset", "umap"]);
add("audio", ["wav", "mp3", "ogg", "flac"]);
add("video", ["mp4", "webm", "mov"]);
add("text", [
  "txt", "md", "markdown", "ini", "cfg", "toml", "json", "yaml", "yml", "xml", "csv", "log",
  "c", "cc", "cpp", "cxx", "h", "hh", "hpp", "inl", "cs", "rs", "go", "py", "js", "mjs", "ts", "tsx", "jsx",
  "lua", "sh", "bat", "ps1", "cmake", "gradle", "java", "kt", "swift", "glsl", "hlsl", "usf", "ush", "shader",
  "uproject", "uplugin", "html", "css", "sql", "gitignore", "loreignore", "verse",
]);

export function extensionOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : name.toLowerCase();
}

export function previewKind(path: string): PreviewKind {
  return EXT[extensionOf(path)] ?? "binary";
}

export const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp",
  svg: "image/svg+xml", avif: "image/avif", wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", flac: "audio/flac",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", gltf: "model/gltf+json", glb: "model/gltf-binary",
  json: "application/json",
};

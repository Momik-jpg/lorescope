/**
 * Small generators for the demo repository: a PNG encoder, a glTF cube and
 * an Unreal package header writer. They keep the demo self-contained, so the
 * repository ships no third-party game assets.
 */
import { deflateSync } from "node:zlib";

// ---------- PNG ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Encode RGBA pixels produced by `pixel(x, y)` as a PNG. */
export function makePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      raw[o++] = r;
      raw[o++] = g;
      raw[o++] = b;
      raw[o++] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- glTF ----------

/** A self-contained glTF 2.0 box (base64 buffer) with a base color. */
export function makeGltfBox(sx: number, sy: number, sz: number, color: [number, number, number]): Buffer {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const faces: Array<{ n: [number, number, number]; v: Array<[number, number, number]> }> = [
    { n: [1, 0, 0], v: [[hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz], [hx, -hy, hz]] },
    { n: [-1, 0, 0], v: [[-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [-hx, -hy, -hz]] },
    { n: [0, 1, 0], v: [[-hx, hy, -hz], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz]] },
    { n: [0, -1, 0], v: [[-hx, -hy, hz], [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz]] },
    { n: [0, 0, 1], v: [[hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz], [-hx, -hy, hz]] },
    { n: [0, 0, -1], v: [[-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz], [hx, -hy, -hz]] },
  ];
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  faces.forEach((f, i) => {
    for (const v of f.v) {
      pos.push(...v);
      nor.push(...f.n);
    }
    const b = i * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const posBuf = Buffer.from(new Float32Array(pos).buffer);
  const norBuf = Buffer.from(new Float32Array(nor).buffer);
  const idxBuf = Buffer.from(new Uint16Array(idx).buffer);
  const bin = Buffer.concat([posBuf, norBuf, idxBuf]);
  const gltf = {
    asset: { version: "2.0", generator: "lorescope-demo" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "Box" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0.1, roughnessFactor: 0.7 } }],
    buffers: [{ byteLength: bin.length, uri: `data:application/octet-stream;base64,${bin.toString("base64")}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBuf.length, target: 34962 },
      { buffer: 0, byteOffset: posBuf.length, byteLength: norBuf.length, target: 34962 },
      { buffer: 0, byteOffset: posBuf.length + norBuf.length, byteLength: idxBuf.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: "VEC3", min: [-hx, -hy, -hz], max: [hx, hy, hz] },
      { bufferView: 1, componentType: 5126, count: nor.length / 3, type: "VEC3" },
      { bufferView: 2, componentType: 5123, count: idx.length, type: "SCALAR" },
    ],
  };
  return Buffer.from(JSON.stringify(gltf, null, 1));
}

// ---------- Unreal package header ----------

export interface SynthExport {
  objectName: string;
  /** Class: an import's object name (negative index) is looked up by name. */
  className: string;
  superName?: string;
  /** 1-based index of the outer export, 0 for top level. */
  outer?: number;
  isAsset?: boolean;
}

export interface SynthPackage {
  packageName: string;
  engine: [number, number, number];
  imports: Array<{ classPackage: string; className: string; objectName: string }>;
  exports: SynthExport[];
  /** Editor thumbnail as the engine stores it: a PNG with red and blue swapped. */
  thumbnail?: { width: number; height: number; png: Buffer };
  /** Names written before the package's own path (other packages it references). */
  leadingNames?: string[];
}

class Writer {
  parts: Buffer[] = [];
  size = 0;
  private push(b: Buffer) {
    this.parts.push(b);
    this.size += b.length;
  }
  i32(v: number) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    this.push(b);
  }
  u32(v: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    this.push(b);
  }
  u16(v: number) {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v);
    this.push(b);
  }
  i64(v: number) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(v));
    this.push(b);
  }
  raw(b: Buffer) {
    this.push(b);
  }
  zeros(n: number) {
    this.push(Buffer.alloc(n));
  }
  fstring(s: string) {
    if (!s) return this.i32(0);
    const b = Buffer.from(`${s}\0`, "latin1");
    this.i32(b.length);
    this.push(b);
  }
  bytes() {
    return Buffer.concat(this.parts);
  }
}

/**
 * Write an editor package header in the UE 5.3 layout (FileVersionUE4 522,
 * FileVersionUE5 1012). Only the parts Lorescope reads are meaningful.
 */
export function makeUAsset(pkg: SynthPackage): Buffer {
  const names = new Map<string, number>();
  const nameOf = (s: string) => {
    if (!names.has(s)) names.set(s, names.size);
    return names.get(s)!;
  };
  nameOf("None");
  for (const n of pkg.leadingNames ?? []) nameOf(n);
  nameOf(pkg.packageName);
  for (const i of pkg.imports) {
    nameOf(i.classPackage);
    nameOf(i.className);
    nameOf(i.objectName);
  }
  for (const e of pkg.exports) nameOf(e.objectName);

  const importIndex = (objectName: string): number => {
    const i = pkg.imports.findIndex((x) => x.objectName === objectName);
    if (i >= 0) return -(i + 1);
    const e = pkg.exports.findIndex((x) => x.objectName === objectName);
    if (e >= 0) return e + 1;
    throw new Error(`unknown object ${objectName}`);
  };

  const build = (offsets: { name: number; imp: number; exp: number; thumb: number }) => {
    const w = new Writer();
    w.u32(0x9e2a83c1);
    w.i32(-8);
    w.i32(864);
    w.i32(522);
    w.i32(1012);
    w.i32(0); // licensee
    w.i32(0); // custom versions
    w.i32(offsets.name); // total header size (approximate)
    w.fstring("None");
    w.u32(0); // package flags
    w.i32(names.size);
    w.i32(offsets.name);
    w.zeros(8); // soft object paths
    w.fstring(""); // localization id
    w.zeros(8); // gatherable text
    w.i32(pkg.exports.length);
    w.i32(offsets.exp);
    w.i32(pkg.imports.length);
    w.i32(offsets.imp);
    w.i32(0); // depends
    w.zeros(8); // soft package refs
    w.i32(0); // searchable names
    w.i32(offsets.thumb); // thumbnail table
    w.zeros(16); // package guid
    w.zeros(16); // persistent guid
    w.i32(0); // generations
    for (let k = 0; k < 2; k++) {
      w.u16(pkg.engine[0]);
      w.u16(pkg.engine[1]);
      w.u16(pkg.engine[2]);
      w.u32(0);
      w.fstring(`++UE5+Release-${pkg.engine[0]}.${pkg.engine[1]}`);
    }
    w.zeros(64); // remaining summary fields Lorescope ignores
    const nameStart = w.size;
    for (const n of names.keys()) {
      w.fstring(n);
      w.u32(0);
    }
    const impStart = w.size;
    for (const i of pkg.imports) {
      w.i32(nameOf(i.classPackage)); w.i32(0);
      w.i32(nameOf(i.className)); w.i32(0);
      w.i32(0);
      w.i32(nameOf(i.objectName)); w.i32(0);
      w.i32(0); w.i32(0); // package name
      w.i32(0); // optional
    }
    const expStart = w.size;
    for (const e of pkg.exports) {
      w.i32(importIndex(e.className));
      w.i32(e.superName ? importIndex(e.superName) : 0);
      w.i32(0); // template
      w.i32(e.outer ?? 0);
      w.i32(nameOf(e.objectName)); w.i32(0);
      w.u32(0); // flags
      w.i64(0); w.i64(0); // serial size / offset
      w.zeros(12);
      w.i32(0); // inherited
      w.u32(0); // package flags
      w.i32(0); // not always loaded
      w.i32(e.isAsset ? 1 : 0);
      w.i32(0); // public hash
      w.zeros(20); // preload deps
      w.i64(0); w.i64(0); // script serialization
    }
    let thumbStart = 0;
    if (pkg.thumbnail) {
      const main = pkg.exports.find((e) => e.isAsset) ?? pkg.exports[0]!;
      const dataStart = w.size;
      w.i32(pkg.thumbnail.width);
      w.i32(pkg.thumbnail.height);
      w.i32(pkg.thumbnail.png.length);
      w.raw(pkg.thumbnail.png);
      thumbStart = w.size;
      w.i32(1);
      w.fstring(main.className);
      w.fstring(main.objectName);
      w.i32(dataStart);
    }
    return { bytes: w.bytes(), nameStart, impStart, expStart, thumbStart };
  };

  // Two passes: the first finds the table offsets, the second writes them.
  const first = build({ name: 0, imp: 0, exp: 0, thumb: 0 });
  return build({ name: first.nameStart, imp: first.impStart, exp: first.expStart, thumb: first.thumbStart }).bytes;
}

/** Build a Blueprint package with the given graphs, functions and components. */
export function makeBlueprint(opts: {
  name: string;
  path: string;
  parent: string;
  graphs: Record<string, Record<string, number>>;
  functions: string[];
  components: Array<[string, string]>;
  thumbnail?: SynthPackage["thumbnail"];
}): Buffer {
  const nodeClasses = new Set<string>();
  for (const nodes of Object.values(opts.graphs)) for (const k of Object.keys(nodes)) nodeClasses.add(k);
  const imports = [
    { classPackage: "/Script/CoreUObject", className: "Class", objectName: "Blueprint" },
    { classPackage: "/Script/CoreUObject", className: "Class", objectName: "BlueprintGeneratedClass" },
    { classPackage: "/Script/CoreUObject", className: "Class", objectName: opts.parent },
    { classPackage: "/Script/CoreUObject", className: "Class", objectName: "EdGraph" },
    { classPackage: "/Script/CoreUObject", className: "Class", objectName: "Function" },
    ...[...nodeClasses].map((c) => ({ classPackage: "/Script/BlueprintGraph", className: "Class", objectName: c })),
    ...[...new Set(opts.components.map(([, c]) => c))].map((c) => ({ classPackage: "/Script/Engine", className: "Class", objectName: c })),
  ];
  const exports: SynthExport[] = [
    { objectName: opts.name, className: "Blueprint", isAsset: true },
    { objectName: `${opts.name}_C`, className: "BlueprintGeneratedClass", superName: opts.parent },
  ];
  for (const fn of opts.functions) exports.push({ objectName: fn, className: "Function", outer: 2 });
  for (const [graph, nodes] of Object.entries(opts.graphs)) {
    exports.push({ objectName: graph, className: "EdGraph", outer: 1 });
    const graphIdx = exports.length;
    let n = 0;
    for (const [cls, count] of Object.entries(nodes)) {
      for (let i = 0; i < count; i++) exports.push({ objectName: `${cls}_${graph}_${n++}`, className: cls, outer: graphIdx });
    }
  }
  for (const [name, cls] of opts.components) exports.push({ objectName: `${name}_GEN_VARIABLE`, className: cls, outer: 2 });
  return makeUAsset({ packageName: opts.path, engine: [5, 4, 4], imports, exports, thumbnail: opts.thumbnail });
}

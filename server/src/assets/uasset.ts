import { decodePng, encodePng, PngDataError, swapRedBlue } from "./png.js";
/**
 * Minimal, dependency-free reader for Unreal Engine package headers
 * (.uasset / .umap). It reads the package file summary, the name map,
 * the import table and the export table, which is enough to tell what an
 * asset is (Blueprint, material, texture, level...), which engine saved
 * it, and what changed between two versions of it.
 *
 * It does not read property data. Layout follows FPackageFileSummary as
 * documented by Epic's engine source and the MIT-licensed UAssetAPI project.
 */

const PACKAGE_MAGIC = 0x9e2a83c1;
const PKG_UNVERSIONED_PROPERTIES = 0x2000;
const PKG_FILTER_EDITOR_ONLY = 0x80000000;

// Object versions (FileVersionUE4) at which the summary layout changed.
const UE4 = {
  WORLD_LEVEL_INFO: 224,
  ADDED_CHUNKID: 278,
  CHUNKID_ARRAY: 326,
  ENGINE_VERSION_OBJECT: 336,
  LOAD_FOR_EDITOR_GAME: 365,
  STRING_ASSET_REFERENCES_MAP: 384,
  COMPATIBLE_ENGINE_VERSION: 444,
  SERIALIZE_TEXT_IN_PACKAGES: 459,
  COOKED_ASSETS_IN_EDITOR_SUPPORT: 485,
  NAME_HASHES_SERIALIZED: 504,
  PRELOAD_DEPENDENCIES: 507,
  TEMPLATE_INDEX_IN_COOKED_EXPORTS: 508,
  ADDED_SEARCHABLE_NAMES: 510,
  EXPORTMAP_64BIT_SIZES: 511,
  LOCALIZATION_ID: 516,
  ADDED_PACKAGE_OWNER: 518,
  NON_OUTER_PACKAGE_IMPORT: 520,
} as const;

// Object versions (FileVersionUE5).
const UE5 = {
  NAMES_REFERENCED_FROM_EXPORT_DATA: 1001,
  PAYLOAD_TOC: 1002,
  OPTIONAL_RESOURCES: 1003,
  REMOVE_OBJECT_EXPORT_PACKAGE_GUID: 1005,
  TRACK_OBJECT_EXPORT_IS_INHERITED: 1006,
  ADD_SOFTOBJECTPATH_LIST: 1008,
  DATA_RESOURCES: 1009,
  SCRIPT_SERIALIZATION_OFFSET: 1010,
  METADATA_SERIALIZATION_OFFSET: 1014,
  VERSE_CELLS: 1015,
  PACKAGE_SAVED_HASH: 1016,
  IMPORT_TYPE_HIERARCHIES: 1018,
} as const;

export interface UAssetImport {
  classPackage: string;
  className: string;
  objectName: string;
  outerIndex: number;
}

export interface UAssetExport {
  objectName: string;
  className: string;
  superName: string | null;
  outerIndex: number;
  serialSize: number;
  isAsset: boolean;
}

export interface UAssetInfo {
  /** Best guess at what kind of asset this is, e.g. "Blueprint", "Material". */
  assetClass: string;
  /** Package path inside the project, when the file records it. */
  packageName: string | null;
  engineVersion: string | null;
  fileVersionUE4: number;
  fileVersionUE5: number | null;
  legacyFileVersion: number;
  unversioned: boolean;
  editorOnlyFiltered: boolean;
  packageFlags: number;
  names: string[];
  imports: UAssetImport[];
  exports: UAssetExport[];
  /** Blueprint-specific summary derived from the export table. */
  blueprint: BlueprintSummary | null;
  /** The editor thumbnail stored in the package, if any (fetch it with extractThumbnail). */
  thumbnail: ThumbnailInfo | null;
  /** Non-fatal problems while reading (the summary may be partial). */
  warnings: string[];
}

export interface ThumbnailInfo {
  objectName: string;
  className: string;
  width: number;
  height: number;
  format: "png" | "jpeg";
}

interface ThumbnailEntry extends ThumbnailInfo {
  dataOffset: number;
  dataLength: number;
}

export interface BlueprintSummary {
  parentClass: string | null;
  functions: string[];
  graphs: string[];
  /** Node class name (e.g. K2Node_CallFunction) -> count. */
  nodeCounts: Record<string, number>;
  /** Graph name (e.g. EventGraph) -> number of nodes in it. */
  graphNodeCounts: Record<string, number>;
  /** "ComponentName: ComponentClass" */
  components: string[];
}

class Reader {
  pos = 0;
  constructor(private readonly buf: Buffer) {}
  get length() {
    return this.buf.length;
  }
  private need(n: number) {
    if (this.pos + n > this.buf.length) {
      throw new RangeError(`unexpected end of file at ${this.pos} (+${n})`);
    }
  }
  i32() {
    this.need(4);
    const v = this.buf.readInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  u32() {
    this.need(4);
    const v = this.buf.readUInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  u16() {
    this.need(2);
    const v = this.buf.readUInt16LE(this.pos);
    this.pos += 2;
    return v;
  }
  i64() {
    this.need(8);
    const v = this.buf.readBigInt64LE(this.pos);
    this.pos += 8;
    return Number(v);
  }
  skip(n: number) {
    this.need(n);
    this.pos += n;
  }
  fstring(): string {
    const len = this.i32();
    if (len === 0) return "";
    if (len > 0) {
      if (len > 1 << 20) throw new RangeError(`implausible string length ${len}`);
      this.need(len);
      const s = this.buf.toString("latin1", this.pos, this.pos + len - 1);
      this.pos += len;
      return s;
    }
    const chars = -len;
    if (chars > 1 << 20) throw new RangeError(`implausible string length ${chars}`);
    this.need(chars * 2);
    const s = this.buf.toString("utf16le", this.pos, this.pos + (chars - 1) * 2);
    this.pos += chars * 2;
    return s;
  }
}

export function isUAsset(buf: Buffer): boolean {
  return buf.length >= 4 && buf.readUInt32LE(0) === PACKAGE_MAGIC;
}

export interface ParseOptions {
  /** File path or name of the package; helps pick the main object in older packages. */
  fileName?: string;
}

export function parseUAsset(buf: Buffer, options: ParseOptions = {}): UAssetInfo {
  if (!isUAsset(buf)) throw new Error("not an Unreal package (bad magic)");
  const r = new Reader(buf);
  const warnings: string[] = [];
  r.skip(4);

  const legacyFileVersion = r.i32();
  if (legacyFileVersion > -2 || legacyFileVersion < -9) {
    warnings.push(`unsupported legacy file version ${legacyFileVersion}`);
  }
  if (legacyFileVersion !== -4) r.i32(); // LegacyUE3Version
  const fileVersionUE4 = r.i32();
  const fileVersionUE5 = legacyFileVersion <= -8 ? r.i32() : null;
  r.i32(); // licensee version
  const ue5 = fileVersionUE5 ?? 0;
  const ue4 = fileVersionUE4;
  const unversioned = ue4 === 0;

  if (ue5 >= UE5.PACKAGE_SAVED_HASH) {
    r.skip(20); // SavedHash
    r.i32(); // TotalHeaderSize
  }
  if (legacyFileVersion <= -2) {
    const count = r.i32();
    if (count < 0 || count > 10000) throw new RangeError(`implausible custom version count ${count}`);
    for (let i = 0; i < count; i++) {
      if (legacyFileVersion <= -6) {
        r.skip(20); // guid + version
      } else if (legacyFileVersion <= -3) {
        r.skip(20);
        r.fstring();
      } else {
        r.skip(8);
      }
    }
  }
  if (ue5 < UE5.PACKAGE_SAVED_HASH) r.i32(); // TotalHeaderSize

  const folderName = r.fstring();
  const packageFlags = r.u32();
  const editorOnlyFiltered = (packageFlags & PKG_FILTER_EDITOR_ONLY) !== 0;
  const unversionedProps = (packageFlags & PKG_UNVERSIONED_PROPERTIES) !== 0;
  const nameCount = r.i32();
  const nameOffset = r.i32();
  if (ue5 >= UE5.ADD_SOFTOBJECTPATH_LIST) r.skip(8);
  if (!editorOnlyFiltered && ue4 >= UE4.LOCALIZATION_ID) r.fstring();
  if (ue4 >= UE4.SERIALIZE_TEXT_IN_PACKAGES) r.skip(8);
  const exportCount = r.i32();
  const exportOffset = r.i32();
  const importCount = r.i32();
  const importOffset = r.i32();

  // The rest of the summary is only needed for the saved engine version.
  let engineVersion: string | null = null;
  let thumbnailTableOffset = 0;
  if (unversioned) {
    warnings.push("unversioned (cooked) package: only the name map can be read without engine version mappings");
  }
  if (!unversioned) try {
    if (ue5 >= UE5.VERSE_CELLS) r.skip(16);
    if (ue5 >= UE5.METADATA_SERIALIZATION_OFFSET) r.skip(4);
    r.i32(); // DependsOffset
    if (ue4 >= UE4.STRING_ASSET_REFERENCES_MAP) r.skip(8);
    if (ue4 >= UE4.ADDED_SEARCHABLE_NAMES) r.skip(4);
    thumbnailTableOffset = r.i32();
    if (ue5 >= UE5.IMPORT_TYPE_HIERARCHIES) r.skip(8);
    if (ue5 < UE5.PACKAGE_SAVED_HASH) r.skip(16); // package guid
    if (!editorOnlyFiltered) {
      if (ue4 >= UE4.ADDED_PACKAGE_OWNER) r.skip(16);
      if (ue4 >= UE4.ADDED_PACKAGE_OWNER && ue4 < UE4.NON_OUTER_PACKAGE_IMPORT) r.skip(16);
    }
    const generations = r.i32();
    if (generations < 0 || generations > 100000) throw new RangeError("implausible generation count");
    r.skip(generations * 8);
    if (ue4 >= UE4.ENGINE_VERSION_OBJECT) {
      const major = r.u16();
      const minor = r.u16();
      const patch = r.u16();
      const changelist = r.u32();
      const branch = r.fstring();
      if (major > 0) {
        void branch;
        engineVersion = `${major}.${minor}.${patch}${changelist ? ` (CL ${changelist})` : ""}`;
      }
    }
  } catch (e) {
    warnings.push(`could not read saved engine version: ${(e as Error).message}`);
  }

  // Name map
  const names: string[] = [];
  try {
    r.pos = nameOffset;
    if (nameCount < 0 || nameCount > 5_000_000) throw new RangeError(`implausible name count ${nameCount}`);
    for (let i = 0; i < nameCount; i++) {
      names.push(r.fstring());
      if (ue4 >= UE4.NAME_HASHES_SERIALIZED) r.skip(4);
    }
  } catch (e) {
    warnings.push(`name map incomplete: ${(e as Error).message}`);
  }

  const fname = (): string => {
    const index = r.i32();
    const number = r.i32();
    const base = names[index] ?? `<name ${index}>`;
    return number > 0 ? `${base}_${number - 1}` : base;
  };

  // Import table
  const imports: UAssetImport[] = [];
  if (!unversioned) try {
    r.pos = importOffset;
    if (importCount < 0 || importCount > 5_000_000) throw new RangeError("implausible import count");
    for (let i = 0; i < importCount; i++) {
      const classPackage = fname();
      const className = fname();
      const outerIndex = r.i32();
      const objectName = fname();
      if (ue4 >= UE4.NON_OUTER_PACKAGE_IMPORT && !editorOnlyFiltered) r.skip(8);
      if (ue5 >= UE5.OPTIONAL_RESOURCES) r.skip(4);
      imports.push({ classPackage, className, objectName, outerIndex });
    }
  } catch (e) {
    warnings.push(`import table incomplete: ${(e as Error).message}`);
  }

  const exportsRaw: Array<{ classIndex: number; superIndex: number; outerIndex: number; objectName: string; serialSize: number; isAsset: boolean }> = [];
  if (!unversioned) try {
    r.pos = exportOffset;
    if (exportCount < 0 || exportCount > 5_000_000) throw new RangeError("implausible export count");
    for (let i = 0; i < exportCount; i++) {
      const classIndex = r.i32();
      const superIndex = r.i32();
      if (ue4 >= UE4.TEMPLATE_INDEX_IN_COOKED_EXPORTS) r.skip(4);
      const outerIndex = r.i32();
      const objectName = fname();
      r.u32(); // object flags
      let serialSize: number;
      if (ue4 < UE4.EXPORTMAP_64BIT_SIZES) {
        serialSize = r.i32();
        r.i32();
      } else {
        serialSize = r.i64();
        r.i64();
      }
      r.skip(12); // forced export, not for client, not for server
      if (ue5 < UE5.REMOVE_OBJECT_EXPORT_PACKAGE_GUID) r.skip(16);
      if (ue5 >= UE5.TRACK_OBJECT_EXPORT_IS_INHERITED) r.skip(4);
      r.u32(); // package flags
      if (ue4 >= UE4.LOAD_FOR_EDITOR_GAME) r.skip(4);
      let isAsset = false;
      if (ue4 >= UE4.COOKED_ASSETS_IN_EDITOR_SUPPORT) isAsset = r.i32() !== 0;
      if (ue5 >= UE5.OPTIONAL_RESOURCES) r.skip(4);
      if (ue4 >= UE4.PRELOAD_DEPENDENCIES) r.skip(20);
      if (!unversionedProps && ue5 >= UE5.SCRIPT_SERIALIZATION_OFFSET) r.skip(16);
      exportsRaw.push({ classIndex, superIndex, outerIndex, objectName, serialSize, isAsset });
    }
  } catch (e) {
    warnings.push(`export table incomplete: ${(e as Error).message}`);
  }

  const resolve = (index: number): string | null => {
    if (index < 0) return imports[-index - 1]?.objectName ?? null;
    if (index > 0) return exportsRaw[index - 1]?.objectName ?? null;
    return null;
  };

  const exports: UAssetExport[] = exportsRaw.map((e) => ({
    objectName: e.objectName,
    className: resolve(e.classIndex) ?? "Class",
    superName: resolve(e.superIndex),
    outerIndex: e.outerIndex,
    serialSize: e.serialSize,
    isAsset: e.isAsset,
  }));

  const shortName = options.fileName ? baseName(options.fileName) : null;
  const packageName = derivePackageName(folderName, names, exports, shortName);
  const blueprint = summarizeBlueprint(exports);
  const assetClass = detectAssetClass(exports, blueprint, shortName ?? (packageName ? baseName(packageName) : null));
  let thumbnail: ThumbnailInfo | null = null;
  let thumbnailEntry: ThumbnailEntry | null = null;
  try {
    const entry = pickThumbnail(readThumbnailTable(buf, thumbnailTableOffset), shortName ?? (packageName ? baseName(packageName) : null));
    if (entry) {
      const { dataOffset: _o, dataLength: _l, ...info } = entry;
      thumbnail = info;
      thumbnailEntry = entry;
    }
  } catch (e) {
    warnings.push(`could not read thumbnail table: ${(e as Error).message}`);
  }

  const result: UAssetInfo = {
    assetClass,
    packageName,
    engineVersion,
    fileVersionUE4,
    fileVersionUE5,
    legacyFileVersion,
    unversioned,
    editorOnlyFiltered,
    packageFlags,
    names,
    imports,
    exports,
    blueprint,
    thumbnail,
    warnings,
  };
  if (thumbnailEntry) thumbnailData.set(result, thumbnailEntry);
  return result;
}

const thumbnailData = new WeakMap<UAssetInfo, ThumbnailEntry>();

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * The thumbnail table: the editor stores a small rendered preview of each asset
 * (FObjectThumbnail) as PNG, or JPEG in newer engines, near the end of the header.
 */
function readThumbnailTable(buf: Buffer, offset: number): ThumbnailEntry[] {
  if (offset <= 0 || offset >= buf.length) return [];
  const r = new Reader(buf);
  r.pos = offset;
  const count = r.i32();
  if (count < 0 || count > 10000) throw new RangeError(`implausible thumbnail count ${count}`);
  const index: Array<{ className: string; objectName: string; at: number }> = [];
  for (let i = 0; i < count; i++) {
    const className = r.fstring();
    const objectPath = r.fstring();
    const at = r.i32();
    index.push({ className, objectName: objectPath.split(/[.:]/).pop() ?? objectPath, at });
  }
  const out: ThumbnailEntry[] = [];
  for (const t of index) {
    if (t.at <= 0 || t.at + 12 > buf.length) continue;
    r.pos = t.at;
    const width = r.i32();
    let height = r.i32();
    if (height < 0) height = -height; // negative height marks JPEG data in UE5
    const length = r.i32();
    if (width <= 0 || width > 4096 || height > 4096 || length <= 0 || r.pos + length > buf.length) continue;
    const head = buf.subarray(r.pos, r.pos + 4);
    const format = head.subarray(0, 4).equals(PNG_SIG) ? "png" : head.subarray(0, 3).equals(JPEG_SIG) ? "jpeg" : null;
    if (!format) continue;
    out.push({ objectName: t.objectName, className: t.className, width, height, format, dataOffset: r.pos, dataLength: length });
  }
  return out;
}

function pickThumbnail(entries: ThumbnailEntry[], shortName: string | null): ThumbnailEntry | null {
  return entries.find((e) => e.objectName === shortName) ?? entries[0] ?? null;
}

/** The editor thumbnail image of a package, as stored (PNG or JPEG), or null. */
export function extractThumbnail(buf: Buffer, options: ParseOptions = {}): { mime: string; data: Buffer } | null {
  const entry = thumbnailData.get(parseUAsset(buf, options));
  if (!entry) return null;
  const data = buf.subarray(entry.dataOffset, entry.dataOffset + entry.dataLength);
  if (entry.format === "jpeg") return { mime: "image/jpeg", data };
  // The editor writes its BGRA pixels into the PNG as if they were RGBA, so red
  // and blue are swapped in the file. Swap them back.
  try {
    return { mime: "image/png", data: encodePng(swapRedBlue(decodePng(data))) };
  } catch (e) {
    // Broken or oversized pixel data: show no thumbnail rather than pass it on.
    if (e instanceof PngDataError) return null;
    // Layouts this reader does not handle (palette, 16 bit) are still valid PNGs.
    return { mime: "image/png", data };
  }
}

function baseName(path: string): string {
  return path.split("/").pop()!.replace(/\.[^.]*$/, "");
}

/** Objects every package carries that never are "the asset" itself. */
const HOUSEKEEPING_CLASSES = new Set(["MetaData", "PackageMetaData", "Package", "ObjectRedirector"]);

function isHousekeeping(e: UAssetExport): boolean {
  return HOUSEKEEPING_CLASSES.has(e.className) || e.objectName.startsWith("Default__");
}

function derivePackageName(
  folderName: string,
  names: string[],
  exports: UAssetExport[],
  shortName: string | null,
): string | null {
  if (folderName && folderName !== "None") return folderName;
  // Editor assets carry their own package path in the name map, next to the
  // paths of every package they reference. Pick the one that matches the file
  // name or a top-level object of this package.
  const candidates = names.filter((n) => /^\/(Game|Engine)\//.test(n) && !n.includes("."));
  const wanted = new Set<string>();
  if (shortName) wanted.add(shortName);
  for (const e of exports) if (e.outerIndex === 0 && !isHousekeeping(e)) wanted.add(e.objectName);
  return candidates.find((n) => wanted.has(baseName(n))) ?? (shortName ? null : (candidates[0] ?? null));
}

const BLUEPRINT_CLASSES = new Set([
  "Blueprint",
  "WidgetBlueprint",
  "AnimBlueprint",
  "EditorUtilityBlueprint",
  "EditorUtilityWidgetBlueprint",
  "LevelScriptBlueprint",
  "ControlRigBlueprint",
  "GameplayAbilityBlueprint",
]);

function summarizeBlueprint(exports: UAssetExport[]): BlueprintSummary | null {
  const bp = exports.find((e) => BLUEPRINT_CLASSES.has(e.className));
  if (!bp) return null;
  const generated = exports.find((e) => /GeneratedClass$/.test(e.className));
  const parentClass = generated?.superName ?? null;
  const functions = exports
    .filter((e) => e.className === "Function" && !e.objectName.startsWith("ExecuteUbergraph") && !e.objectName.includes("K2Node_"))
    .map((e) => e.objectName);
  const graphIndex = new Map<number, string>();
  exports.forEach((e, i) => {
    if (e.className === "EdGraph") graphIndex.set(i + 1, e.objectName);
  });
  const graphs = [...graphIndex.values()];
  const nodeCounts: Record<string, number> = {};
  const graphNodeCounts: Record<string, number> = {};
  for (const e of exports) {
    const isNode = /^(K2Node|AnimGraphNode|MaterialGraphNode|EdGraphNode)/.test(e.className);
    if (!isNode) continue;
    nodeCounts[e.className] = (nodeCounts[e.className] ?? 0) + 1;
    const graph = graphIndex.get(e.outerIndex);
    if (graph) graphNodeCounts[graph] = (graphNodeCounts[graph] ?? 0) + 1;
  }
  const components = exports
    .filter((e) => e.className.endsWith("Component") && !graphIndex.has(e.outerIndex))
    .map((e) => `${e.objectName.replace(/_GEN_VARIABLE$/, "")}: ${e.className}`);
  return { parentClass, functions, graphs, nodeCounts, graphNodeCounts, components: [...new Set(components)].sort() };
}

function detectAssetClass(exports: UAssetExport[], blueprint: BlueprintSummary | null, shortName: string | null): string {
  // A map carries a level script Blueprint, but the package is the World.
  const world = exports.find((e) => e.outerIndex === 0 && e.className === "World");
  if (world) return "World";
  if (blueprint) {
    const bp = exports.find((e) => BLUEPRINT_CLASSES.has(e.className));
    return bp?.className ?? "Blueprint";
  }
  const topLevel = exports.filter((e) => e.outerIndex === 0 && !isHousekeeping(e));
  const asset =
    exports.find((e) => e.isAsset && !isHousekeeping(e)) ??
    (shortName ? topLevel.find((e) => e.objectName === shortName) : undefined) ??
    // Older packages lack the "is asset" flag: the biggest top-level object is the asset.
    [...topLevel].sort((a, b) => b.serialSize - a.serialSize)[0];
  if (asset) return asset.className;
  return "Unknown";
}

export interface UAssetDiff {
  assetClassChanged: { from: string; to: string } | null;
  engineVersionChanged: { from: string | null; to: string | null } | null;
  exports: { added: string[]; removed: string[] };
  imports: { added: string[]; removed: string[] };
  blueprint: {
    functions: { added: string[]; removed: string[] };
    components: { added: string[]; removed: string[] };
    graphs: { added: string[]; removed: string[] };
    nodeCounts: Array<{ node: string; from: number; to: number }>;
    graphNodeCounts: Array<{ graph: string; from: number; to: number }>;
    parentClassChanged: { from: string | null; to: string | null } | null;
  } | null;
}

function setDiff(a: string[], b: string[]) {
  const sa = new Set(a);
  const sb = new Set(b);
  return {
    added: [...sb].filter((x) => !sa.has(x)).sort(),
    removed: [...sa].filter((x) => !sb.has(x)).sort(),
  };
}

function countDiff(before: Record<string, number>, after: Record<string, number>) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys]
    .map((key) => ({ key, from: before[key] ?? 0, to: after[key] ?? 0 }))
    .filter((n) => n.from !== n.to)
    .sort((x, y) => Math.abs(y.to - y.from) - Math.abs(x.to - x.from) || x.key.localeCompare(y.key));
}

/** Structural diff between two versions of the same asset. */
export function diffUAsset(before: UAssetInfo, after: UAssetInfo): UAssetDiff {
  const exportKey = (e: UAssetExport) => `${e.className} ${e.objectName}`;
  const importKey = (i: UAssetImport) => `${i.className} ${i.objectName}`;
  let blueprint: UAssetDiff["blueprint"] = null;
  if (before.blueprint || after.blueprint) {
    const empty: BlueprintSummary = { functions: [], components: [], graphs: [], nodeCounts: {}, graphNodeCounts: {}, parentClass: null };
    const b = before.blueprint ?? empty;
    const a = after.blueprint ?? empty;
    blueprint = {
      parentClassChanged: b.parentClass !== a.parentClass ? { from: b.parentClass, to: a.parentClass } : null,
      functions: setDiff(b.functions, a.functions),
      components: setDiff(b.components, a.components),
      graphs: setDiff(b.graphs, a.graphs),
      nodeCounts: countDiff(b.nodeCounts, a.nodeCounts).map(({ key, from, to }) => ({ node: key, from, to })),
      graphNodeCounts: countDiff(b.graphNodeCounts, a.graphNodeCounts).map(({ key, from, to }) => ({ graph: key, from, to })),
    };
  }
  return {
    assetClassChanged: before.assetClass !== after.assetClass ? { from: before.assetClass, to: after.assetClass } : null,
    engineVersionChanged:
      before.engineVersion !== after.engineVersion ? { from: before.engineVersion, to: after.engineVersion } : null,
    exports: setDiff(before.exports.map(exportKey), after.exports.map(exportKey)),
    imports: setDiff(before.imports.map(importKey), after.imports.map(importKey)),
    blueprint,
  };
}

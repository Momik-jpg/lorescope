import { describe, expect, it } from "vitest";
import { diffUAsset, extractThumbnail, isUAsset, parseUAsset } from "../server/src/assets/uasset.js";
import { decodePng } from "../server/src/assets/png.js";
import { makeBlueprint, makePng, makeUAsset } from "../server/src/demo/synth.js";

const hero = (dash: boolean) =>
  makeBlueprint({
    name: "BP_Hero",
    path: "/Game/BP_Hero",
    parent: "Character",
    functions: dash ? ["Dash"] : [],
    graphs: { EventGraph: { K2Node_Event: 2, K2Node_CallFunction: dash ? 5 : 3 } },
    components: dash ? [["Camera", "CameraComponent"], ["Trail", "NiagaraComponent"]] : [["Camera", "CameraComponent"]],
  });

describe("parseUAsset", () => {
  it("finds the main object in older packages without asset flags", () => {
    const buf = makeUAsset({
      packageName: "/Game/Weapons/T_Gun_N",
      engine: [4, 22, 0],
      leadingNames: ["/Game/Weapons/M_Gun"],
      imports: [
        { classPackage: "/Script/CoreUObject", className: "Class", objectName: "MetaData" },
        { classPackage: "/Script/CoreUObject", className: "Class", objectName: "Texture2D" },
      ],
      exports: [
        { objectName: "PackageMetaData", className: "MetaData" },
        { objectName: "T_Gun_N", className: "Texture2D" },
      ],
    });
    const info = parseUAsset(buf, { fileName: "Content/Weapons/T_Gun_N.uasset" });
    expect(info.assetClass).toBe("Texture2D");
    expect(info.packageName).toBe("/Game/Weapons/T_Gun_N");
    // Without the file name the top-level object still decides.
    expect(parseUAsset(buf).assetClass).toBe("Texture2D");
    expect(parseUAsset(buf).packageName).toBe("/Game/Weapons/T_Gun_N");
  });

  it("extracts the editor thumbnail with corrected colors", () => {
    // The editor stores BGRA bytes in a PNG that claims RGBA: pure blue is written as (255, 0, 0).
    const stored = makePng(4, 4, () => [255, 0, 0, 255]);
    const buf = makeUAsset({
      packageName: "/Game/Props/SM_Crate",
      engine: [5, 3, 0],
      imports: [{ classPackage: "/Script/Engine", className: "Class", objectName: "StaticMesh" }],
      exports: [{ objectName: "SM_Crate", className: "StaticMesh", isAsset: true }],
      thumbnail: { width: 4, height: 4, png: stored },
    });
    const info = parseUAsset(buf);
    expect(info.thumbnail).toMatchObject({ objectName: "SM_Crate", className: "StaticMesh", width: 4, height: 4, format: "png" });
    const thumb = extractThumbnail(buf)!;
    expect(thumb.mime).toBe("image/png");
    const img = decodePng(thumb.data);
    expect([...img.data.subarray(0, 4)]).toEqual([0, 0, 255, 255]);
    expect(extractThumbnail(hero(false))).toBeNull();
  });

  it("reports maps as World", () => {
    const buf = makeUAsset({
      packageName: "/Game/Maps/Arena",
      engine: [5, 3, 0],
      imports: [
        { classPackage: "/Script/Engine", className: "Class", objectName: "World" },
        { classPackage: "/Script/Engine", className: "Class", objectName: "Level" },
      ],
      exports: [
        { objectName: "Arena", className: "World", isAsset: true },
        { objectName: "PersistentLevel", className: "Level", outer: 1 },
      ],
    });
    expect(parseUAsset(buf, { fileName: "Arena.umap" }).assetClass).toBe("World");
  });

  it("rejects non-packages", () => {
    expect(isUAsset(Buffer.from("hello"))).toBe(false);
    expect(() => parseUAsset(Buffer.from("not a package at all"))).toThrow(/magic/);
  });

  it("reads a Blueprint header", () => {
    const info = parseUAsset(hero(true));
    expect(info.warnings).toEqual([]);
    expect(info.assetClass).toBe("Blueprint");
    expect(info.engineVersion).toMatch(/^5\.4\.4/);
    expect(info.fileVersionUE4).toBe(522);
    expect(info.fileVersionUE5).toBe(1012);
    expect(info.blueprint?.parentClass).toBe("Character");
    expect(info.blueprint?.functions).toEqual(["Dash"]);
    expect(info.blueprint?.graphNodeCounts).toEqual({ EventGraph: 7 });
    expect(info.blueprint?.components).toEqual(["Camera: CameraComponent", "Trail: NiagaraComponent"]);
  });

  it("reports the class of non-Blueprint assets", () => {
    const buf = makeUAsset({
      packageName: "/Game/T_Rock",
      engine: [5, 4, 0],
      imports: [{ classPackage: "/Script/CoreUObject", className: "Class", objectName: "Texture2D" }],
      exports: [{ objectName: "T_Rock", className: "Texture2D", isAsset: true }],
    });
    const info = parseUAsset(buf);
    expect(info.assetClass).toBe("Texture2D");
    expect(info.blueprint).toBeNull();
  });

  it("survives truncated files with a warning", () => {
    const buf = hero(true);
    const info = parseUAsset(buf.subarray(0, Math.floor(buf.length * 0.6)));
    expect(info.warnings.length).toBeGreaterThan(0);
  });
});

describe("diffUAsset", () => {
  it("lists Blueprint changes", () => {
    const d = diffUAsset(parseUAsset(hero(false)), parseUAsset(hero(true)));
    expect(d.blueprint?.functions.added).toEqual(["Dash"]);
    expect(d.blueprint?.components.added).toEqual(["Trail: NiagaraComponent"]);
    expect(d.blueprint?.graphNodeCounts).toEqual([{ graph: "EventGraph", from: 5, to: 7 }]);
    expect(d.blueprint?.nodeCounts).toEqual([{ node: "K2Node_CallFunction", from: 3, to: 5 }]);
    expect(d.assetClassChanged).toBeNull();
  });
});

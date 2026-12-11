import { describe, expect, it } from "vitest";
import { diffUAsset, isUAsset, parseUAsset } from "../server/src/assets/uasset.js";
import { makeBlueprint, makeUAsset } from "../server/src/demo/synth.js";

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

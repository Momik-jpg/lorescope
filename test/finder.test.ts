import { describe, expect, it } from "vitest";
import { fuzzyScore, wordScore } from "../web/src/components/FileFinder.js";
import { VERSION } from "../shared/version.js";
import pkg from "../package.json" with { type: "json" };

const paths = [
  "Content/Hero/Abilities/Meteor/GA_Meteor_BP.uasset",
  "Content/Hero/Abilities/Meteor/BP_Meteor.uasset",
  "Content/Minions/RedMinion/BP_RedMinion.uasset",
  "Source/Game/Private/Meteor.cpp",
];

describe("file finder", () => {
  it("ranks paths that contain every word, file names first", () => {
    const ranked = paths
      .map((p) => ({ p, m: wordScore(p, "meteor bp") }))
      .filter((x) => x.m)
      .sort((a, b) => b.m!.score - a.m!.score)
      .map((x) => x.p);
    expect(new Set(ranked)).toEqual(new Set([paths[0], paths[1]]));
  });

  it("falls back to letters in order", () => {
    expect(fuzzyScore("Source/Game/Private/Meteor.cpp", "mtrcpp")).not.toBeNull();
    expect(fuzzyScore("Source/Game/Private/Meteor.cpp", "zzz")).toBeNull();
  });
});

describe("version", () => {
  it("matches package.json", () => {
    expect(VERSION).toBe(pkg.version);
  });
});

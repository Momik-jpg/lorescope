import { createHash } from "node:crypto";
import type { LoreBackend } from "../backend/backend.js";
import { NotFoundError } from "../backend/backend.js";
import type { Branch, BranchComparison, FileChange, RepoSummary, Revision, RevisionDetail, TreeEntry } from "../../../shared/types.js";
import { makeBlueprint, makeGltfBox, makePng } from "./synth.js";

type Snapshot = Map<string, Buffer>;

interface DemoRevision extends Revision {
  snapshot: Snapshot;
}

const REPO: RepoSummary = {
  name: "arena-shooter",
  url: "demo://arena-shooter",
  description: "Built-in sample Unreal project: Blueprints, textures and meshes across two branches.",
  defaultBranch: "main",
};

function crateTexture(variant: "old" | "new") {
  return makePng(128, 128, (x, y) => {
    const plank = Math.floor(y / 32);
    const grain = Math.sin((x + plank * 17) * 0.35 + Math.sin(y * 0.2) * 2) * 18;
    const edge = x < 6 || x > 121 || y % 32 < 3 ? -60 : 0;
    const diag = Math.abs(x - y) < 5 || Math.abs(127 - x - y) < 5 ? -50 : 0;
    if (variant === "old") {
      return [clamp(150 + grain + edge + diag), clamp(105 + grain * 0.7 + edge + diag), clamp(60 + edge + diag), 255];
    }
    // Repainted: darker, red-tinted planks with a warning stripe and scratches.
    const stripe = y > 56 && y < 72 && Math.floor((x + y) / 8) % 2 === 0;
    const scratch = (x * 7 + y * 3) % 97 === 0 || (x * 5 - y * 2 + 400) % 89 === 0;
    if (stripe) return [235, 190, 40, 255];
    if (scratch) return [220, 210, 190, 255];
    return [clamp(120 + grain + edge + diag), clamp(60 + grain * 0.5 + edge + diag), clamp(45 + edge + diag), 255];
  });
}

function emblemTexture() {
  return makePng(96, 96, (x, y) => {
    const dx = x - 48, dy = y - 48;
    const r = Math.sqrt(dx * dx + dy * dy);
    const a = Math.atan2(dy, dx);
    if (r > 44) return [0, 0, 0, 0];
    if (r > 38) return [30, 30, 40, 255];
    const star = r < 28 * (0.55 + 0.45 * Math.abs(Math.cos(a * 2.5)));
    return star ? [250, 200, 60, 255] : [40, 90, 200, 255];
  });
}

function placeholderTexture() {
  return makePng(64, 64, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [255, 0, 255, 255] : [0, 0, 0, 255]);
}

function clamp(v: number) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

const HERO_H = `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "HeroCharacter.generated.h"

UCLASS()
class ARENA_API AHeroCharacter : public ACharacter
{
\tGENERATED_BODY()

public:
\tAHeroCharacter();

\tUPROPERTY(EditAnywhere, Category = "Movement")
\tfloat SprintSpeed = 900.f;
};
`;

const heroCpp = (speed: string, extra = "") => `#include "HeroCharacter.h"
#include "GameFramework/CharacterMovementComponent.h"

AHeroCharacter::AHeroCharacter()
{
\tPrimaryActorTick.bCanEverTick = true;
\tGetCharacterMovement()->MaxWalkSpeed = ${speed};
\tGetCharacterMovement()->JumpZVelocity = 620.f;
}
${extra}`;

const README = `# Arena Shooter

Sample project used by the Lorescope demo. Open a file to preview it, or open
the review "Hero dash ability" to see image, mesh and Blueprint diffs.
`;

/**
 * A small editor-style thumbnail for BP_Hero: a capsule character on a grey
 * floor, with a dash trail in the newer version. Written with red and blue
 * swapped, the way the editor stores thumbnails.
 */
function heroThumbnail(withDash: boolean) {
  const size = 128;
  const png = makePng(size, size, (x, y) => {
    let c: [number, number, number] = y < 70 ? [196, 201, 209] : (Math.floor(x / 16) + Math.floor(y / 8)) % 2 ? [150, 156, 166] : [134, 140, 150];
    const dx = (x - 64) / 16, dy = (y - 62) / 38;
    const body = dx * dx + dy * dy <= 1;
    const head = (x - 64) ** 2 + (y - 22) ** 2 <= 12 ** 2;
    const shadow = ((x - 70) / 26) ** 2 + ((y - 102) / 5) ** 2 <= 1;
    if (shadow) c = [c[0] - 40, c[1] - 40, c[2] - 40];
    if (withDash && y > 40 && y < 92 && x < 48 && x > 6 && (y - 40) % 12 < 4) c = [255, 140, 60];
    if (body || head) c = [70, 130, 230];
    if (head && (x - 68) ** 2 + (y - 20) ** 2 <= 9) c = [240, 245, 255];
    return [c[2], c[1], c[0], 255];
  });
  return { width: size, height: size, png };
}

function heroBlueprint(withDash: boolean) {
  return makeBlueprint({
    thumbnail: heroThumbnail(withDash),
    name: "BP_Hero",
    path: "/Game/Blueprints/BP_Hero",
    parent: "HeroCharacter",
    functions: withDash ? ["ApplyDamage", "Dash", "ResetDash"] : ["ApplyDamage"],
    graphs: withDash
      ? {
          EventGraph: { K2Node_Event: 3, K2Node_CallFunction: 9, K2Node_VariableGet: 6, K2Node_IfThenElse: 2, K2Node_Timeline: 1 },
          ApplyDamage: { K2Node_FunctionEntry: 1, K2Node_CallFunction: 4, K2Node_VariableSet: 1 },
          Dash: { K2Node_FunctionEntry: 1, K2Node_CallFunction: 5, K2Node_VariableGet: 3, K2Node_IfThenElse: 1 },
          ResetDash: { K2Node_FunctionEntry: 1, K2Node_VariableSet: 1 },
          UserConstructionScript: { K2Node_FunctionEntry: 1 },
        }
      : {
          EventGraph: { K2Node_Event: 2, K2Node_CallFunction: 5, K2Node_VariableGet: 3, K2Node_IfThenElse: 1 },
          ApplyDamage: { K2Node_FunctionEntry: 1, K2Node_CallFunction: 4, K2Node_VariableSet: 1 },
          UserConstructionScript: { K2Node_FunctionEntry: 1 },
        },
    components: withDash
      ? [["Camera", "CameraComponent"], ["SpringArm", "SpringArmComponent"], ["DashTrail", "NiagaraComponent"]]
      : [["Camera", "CameraComponent"], ["SpringArm", "SpringArmComponent"]],
  });
}

function sig(parent: string | null, snapshot: Snapshot, message: string): string {
  const h = createHash("sha256");
  h.update(parent ?? "root");
  h.update(message);
  for (const [p, b] of [...snapshot].sort(([a], [b]) => a.localeCompare(b))) {
    h.update(p);
    h.update(b);
  }
  return h.digest("hex");
}

export class DemoBackend implements LoreBackend {
  readonly kind = "demo" as const;
  private revisions = new Map<string, DemoRevision>();
  private branchHeads = new Map<string, string[]>(); // branch -> revision ids, oldest first

  constructor() {
    const main: DemoRevision[] = [];
    const t0 = Date.parse("2026-11-02T09:00:00Z");
    const commit = (branch: string, parent: DemoRevision | null, author: string, message: string, change: (s: Snapshot) => void, hours: number, list: DemoRevision[]) => {
      const snapshot: Snapshot = new Map(parent?.snapshot ?? []);
      change(snapshot);
      const id = sig(parent?.id ?? null, snapshot, message);
      const rev: DemoRevision = {
        id,
        number: list.length + 1,
        branch,
        message,
        author,
        timestamp: new Date(t0 + hours * 3600_000).toISOString(),
        parents: parent ? [parent.id] : [],
        snapshot,
      };
      list.push(rev);
      this.revisions.set(id, rev);
      return rev;
    };

    const r1 = commit("main", null, "maya", "Initial project layout", (s) => {
      s.set("README.md", Buffer.from(README));
      s.set("Config/DefaultGame.ini", Buffer.from("[/Script/EngineSettings.GeneralProjectSettings]\nProjectName=Arena Shooter\n"));
      s.set("Source/Arena/HeroCharacter.h", Buffer.from(HERO_H));
      s.set("Source/Arena/HeroCharacter.cpp", Buffer.from(heroCpp("600.f")));
      s.set("Content/Blueprints/BP_Hero.uasset", heroBlueprint(false));
      s.set("Content/Textures/T_Crate_D.png", crateTexture("old"));
      s.set("Content/Textures/T_Placeholder.png", placeholderTexture());
      s.set("Content/Meshes/SM_Crate.gltf", makeGltfBox(1, 1, 1, [0.6, 0.42, 0.25]));
    }, 0, main);
    const r2 = commit("main", r1, "jonas", "Tune hero walk speed", (s) => {
      s.set("Source/Arena/HeroCharacter.cpp", Buffer.from(heroCpp("650.f")));
    }, 26, main);
    commit("main", r2, "maya", "Add level design notes", (s) => {
      s.set("Docs/LevelDesign.md", Buffer.from("# Level design\n\n- Crates are 1 m cubes.\n- Keep sightlines under 40 m.\n"));
    }, 50, main);

    const feature: DemoRevision[] = [];
    const f1 = commit("hero-dash", r2, "lena", "Hero: dash ability with trail", (s) => {
      s.set("Content/Blueprints/BP_Hero.uasset", heroBlueprint(true));
      s.set(
        "Source/Arena/HeroCharacter.cpp",
        Buffer.from(heroCpp("650.f", "\nvoid AHeroCharacter::Dash()\n{\n\tLaunchCharacter(GetActorForwardVector() * DashStrength, true, false);\n}\n")),
      );
      s.set("Content/Textures/T_Crate_D.png", crateTexture("new"));
    }, 72, feature);
    commit("hero-dash", f1, "lena", "Bigger crate, new team emblem, drop placeholder", (s) => {
      s.set("Content/Meshes/SM_Crate.gltf", makeGltfBox(1.2, 1.2, 1.2, [0.5, 0.25, 0.18]));
      s.set("Content/Textures/T_Emblem.png", emblemTexture());
      s.delete("Content/Textures/T_Placeholder.png");
    }, 75, feature);

    this.branchHeads.set("main", main.map((r) => r.id));
    this.branchHeads.set("hero-dash", feature.map((r) => r.id));
  }

  async listRepos() {
    return [REPO];
  }

  async getRepo(repo: string) {
    return repo === REPO.name ? REPO : null;
  }

  private check(repo: string) {
    if (repo !== REPO.name) throw new NotFoundError(`no repository ${repo}`);
  }

  async branches(repo: string): Promise<Branch[]> {
    this.check(repo);
    return [...this.branchHeads].map(([name, ids]) => {
      const latest = this.revisions.get(ids[ids.length - 1]!)!;
      return { name, latest: latest.id, latestNumber: latest.number, protected: name === "main" };
    });
  }

  private resolve(spec: string): DemoRevision {
    const direct = this.revisions.get(spec);
    if (direct) return direct;
    const m = /^(.*)@(LATEST|\d+)$/i.exec(spec);
    if (m) {
      const ids = this.branchHeads.get(m[1]!);
      if (ids) {
        const id = m[2]!.toUpperCase() === "LATEST" ? ids[ids.length - 1] : ids[Number(m[2]) - 1];
        if (id) return this.revisions.get(id)!;
      }
    }
    const ids = this.branchHeads.get(spec);
    if (ids) return this.revisions.get(ids[ids.length - 1]!)!;
    const prefix = [...this.revisions.keys()].filter((k) => k.startsWith(spec));
    if (spec.length >= 6 && prefix.length === 1) return this.revisions.get(prefix[0]!)!;
    throw new NotFoundError(`no revision ${spec}`);
  }

  private strip(r: DemoRevision): Revision {
    const { snapshot: _s, ...rest } = r;
    return rest;
  }

  private ancestry(r: DemoRevision): DemoRevision[] {
    const out: DemoRevision[] = [];
    let cur: DemoRevision | undefined = r;
    while (cur) {
      out.push(cur);
      cur = cur.parents[0] ? this.revisions.get(cur.parents[0]) : undefined;
    }
    return out;
  }

  async history(repo: string, opts: { branch?: string; revision?: string; limit: number }) {
    this.check(repo);
    const start = this.resolve(opts.revision ?? `${opts.branch ?? REPO.defaultBranch}@LATEST`);
    return this.ancestry(start).slice(0, opts.limit).map((r) => this.strip(r));
  }

  async revision(repo: string, revision: string): Promise<RevisionDetail> {
    this.check(repo);
    const r = this.resolve(revision);
    const parent = r.parents[0] ? this.revisions.get(r.parents[0]) : undefined;
    return { revision: this.strip(r), changes: diffSnapshots(parent?.snapshot ?? new Map(), r.snapshot) };
  }

  async tree(repo: string, revision: string, path: string): Promise<TreeEntry[]> {
    this.check(repo);
    const r = this.resolve(revision);
    const prefix = path ? `${path.replace(/\/$/, "")}/` : "";
    const entries = new Map<string, TreeEntry>();
    for (const [p, b] of r.snapshot) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const [head, ...tail] = rest.split("/");
      if (!head) continue;
      if (tail.length) {
        entries.set(head, { name: head, path: prefix + head, type: "dir", size: null });
      } else {
        entries.set(head, { name: head, path: p, type: "file", size: b.length });
      }
    }
    if (prefix && entries.size === 0) throw new NotFoundError(`no directory ${path}`);
    return sortTree([...entries.values()]);
  }

  async files(repo: string, revision: string): Promise<string[]> {
    this.check(repo);
    return [...this.resolve(revision).snapshot.keys()].sort();
  }

  async readFile(repo: string, revision: string, path: string) {
    this.check(repo);
    return this.resolve(revision).snapshot.get(path) ?? null;
  }

  async diff(repo: string, from: string, to: string) {
    this.check(repo);
    return diffSnapshots(this.resolve(from).snapshot, this.resolve(to).snapshot);
  }

  async compareBranches(repo: string, source: string, target: string): Promise<BranchComparison> {
    this.check(repo);
    const head = this.resolve(`${source}@LATEST`);
    const targetHead = this.resolve(`${target}@LATEST`);
    const targetAncestors = new Set(this.ancestry(targetHead).map((r) => r.id));
    const base = this.ancestry(head).find((r) => targetAncestors.has(r.id)) ?? head;
    return { base: base.id, head: head.id, changes: diffSnapshots(base.snapshot, head.snapshot) };
  }

  async fileHistory(repo: string, path: string, opts: { branch?: string; limit: number }) {
    this.check(repo);
    const start = this.resolve(`${opts.branch ?? REPO.defaultBranch}@LATEST`);
    const out: Revision[] = [];
    for (const r of this.ancestry(start)) {
      const parent = r.parents[0] ? this.revisions.get(r.parents[0]) : undefined;
      const now = r.snapshot.get(path);
      const before = parent?.snapshot.get(path);
      if (now !== before && !(now && before && now.equals(before))) out.push(this.strip(r));
      if (out.length >= opts.limit) break;
    }
    return out;
  }
}

export function sortTree(entries: TreeEntry[]): TreeEntry[] {
  return entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
}

function diffSnapshots(before: Snapshot, after: Snapshot): FileChange[] {
  const changes: FileChange[] = [];
  for (const [p, b] of after) {
    const old = before.get(p);
    if (!old) changes.push({ path: p, kind: "added" });
    else if (!old.equals(b)) changes.push({ path: p, kind: "modified" });
  }
  for (const p of before.keys()) if (!after.has(p)) changes.push({ path: p, kind: "deleted" });
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

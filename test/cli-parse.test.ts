import { describe, expect, it } from "vitest";
import { checkComplete, collectRevisions, indexTree, parseEvents } from "../server/src/backend/cliBackend.js";
import { NotFoundError } from "../server/src/backend/backend.js";

// Output recorded from lore 0.15.1 (`lore --json ...`).
const OK = '{"tagName":"complete","data":{"status":0,"error":{"errorCode":0,"message":"","traceLocations":[]}}}';

const HISTORY = `
{"tagName":"revisionHistory","data":{"repository":"01a2","branch":"b-feat"}}
{"tagName":"revisionHistoryEntry","data":{"revision":"4344","revisionNumber":2,"parent":["9d0f","0000000000000000"]}}
{"tagName":"metadata","data":{"key":"branch","value":{"tagName":"context","data":"b-feat"}}}
{"tagName":"metadata","data":{"key":"timestamp","value":{"tagName":"numeric","data":1796973466264}}}
{"tagName":"metadata","data":{"key":"message","value":{"tagName":"string","data":"feat work\\n\\nbody line"}}}
{"tagName":"metadata","data":{"key":"created-by","value":{"tagName":"string","data":"maya@example.com"}}}
{"tagName":"revisionHistoryEntry","data":{"revision":"9d0f","revisionNumber":1,"parent":["0000000000000000","0000000000000000"]}}
{"tagName":"metadata","data":{"key":"branch","value":{"tagName":"context","data":"b-main"}}}
{"tagName":"metadata","data":{"key":"message","value":{"tagName":"string","data":"first"}}}
${OK}`;

const DUMP = `
{"tagName":"repositoryDumpBegin","data":{"repository":"01a2","revision":"4344"}}
{"tagName":"repositoryStateDumpNode","data":{"name":"Content/","id":2,"parent":0,"sibling":0,"mode":0,"size":7,"flags":0,"typeData":"child 4"}}
{"tagName":"repositoryStateDumpNode","data":{"name":"Content/a.cpp","id":4,"parent":2,"sibling":3,"mode":0,"size":7,"flags":1,"typeData":"addr 08"}}
{"tagName":"repositoryStateDumpNode","data":{"name":"Content/Tex/","id":3,"parent":2,"sibling":0,"mode":0,"size":0,"flags":0,"typeData":"child 0"}}
{"tagName":"repositoryStateDumpNode","data":{"name":"README.md","id":5,"parent":0,"sibling":2,"mode":0,"size":12,"flags":1,"typeData":"addr 09"}}
${OK}`;

describe("lore --json parsing", () => {
  it("collects revisions with their metadata", () => {
    const names = new Map([["b-feat", "feat"], ["b-main", "main"]]);
    const revs = collectRevisions(parseEvents(HISTORY), ["revisionHistoryEntry"], (id) => names.get(id) ?? null);
    expect(revs).toEqual([
      { id: "4344", number: 2, branch: "feat", message: "feat work\n\nbody line", author: "maya@example.com", timestamp: new Date(1796973466264).toISOString(), parents: ["9d0f"] },
      { id: "9d0f", number: 1, branch: "main", message: "first", author: "unknown", timestamp: null, parents: [] },
    ]);
  });

  it("indexes a tree dump by directory", () => {
    const index = indexTree(parseEvents(DUMP));
    expect(index.get("")).toEqual([
      { name: "Content", path: "Content", type: "dir", size: null },
      { name: "README.md", path: "README.md", type: "file", size: 12 },
    ]);
    expect(index.get("Content")!.map((e) => e.name)).toEqual(["Tex", "a.cpp"]);
    expect(index.get("Content/Tex")).toEqual([]);
  });

  it("turns failed commands into errors", () => {
    const notFound = parseEvents('{"tagName":"complete","data":{"status":82,"error":{"errorCode":82,"message":"file not found: nope.txt"}}}');
    expect(() => checkComplete(notFound)).toThrow(NotFoundError);
    const other = parseEvents('{"tagName":"complete","data":{"status":3,"error":{"errorCode":3,"message":"connection refused"}}}');
    expect(() => checkComplete(other)).toThrow(/connection refused/);
    expect(() => checkComplete(parseEvents("garbage"))).toThrow(/without a result/);
  });
});

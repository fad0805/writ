import { describe, expect, it } from "vitest";
import { normalizeColumns } from "@/components/deck/config";

describe("deck column config", () => {
  it("keeps unique ids for duplicate search and tag columns", () => {
    const columns = normalizeColumns([
      { kind: "search", id: "search-1", query: "first" },
      { kind: "search", id: "search-2", query: "second" },
      { kind: "tag", id: "tag-1", tag: "#Writ" },
      { kind: "tag", id: "tag-2", tag: "writ" },
    ]);

    expect(columns).toEqual([
      { kind: "search", id: "search-1", query: "first" },
      { kind: "search", id: "search-2", query: "second" },
      { kind: "tag", id: "tag-1", tag: "writ" },
      { kind: "tag", id: "tag-2", tag: "writ" },
    ]);
  });

  it("assigns ids to legacy columns", () => {
    const columns = normalizeColumns(["home", { kind: "tag", tag: "#Writ" }]);
    expect(columns).toEqual([
      { kind: "home", id: "home" },
      { kind: "tag", id: "tag", tag: "writ" },
    ]);
  });
});

describe("deck list columns", () => {
  it("keeps list columns with a valid list id and dedupes the same list", () => {
    const columns = normalizeColumns([
      { kind: "list", id: "list-1", listId: 7, listTitle: "친구들" },
      { kind: "list", id: "list-2", listId: 7, listTitle: "중복" },
      { kind: "list", id: "list-3", listId: "bad" },
      { kind: "list", id: "list-4", listId: 8 },
    ]);
    expect(columns).toEqual([
      { kind: "list", id: "list-1", listId: 7, listTitle: "친구들" },
      { kind: "list", id: "list-4", listId: 8, listTitle: "" },
    ]);
  });
});

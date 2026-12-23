import { describe, expect, it } from "vitest";
import type { CustomProxyGroup } from "@subboost/core/types/config";
import { initialState, type SubscriptionSource } from "./definitions";
import { createSourcesSelector, selectCustomGroupsWithoutAdvanced } from "./source-selectors";

describe("list selectors", () => {
  it("keeps the sources until a selected field, their number or their order changes", () => {
    const select = createSourcesSelector("id", "tag");
    const from = (...sources: SubscriptionSource[]) => select({ ...initialState, sources });
    const first: SubscriptionSource = { id: "1", type: "url", content: "https://a.example", tag: "A" };
    const second: SubscriptionSource = { id: "2", type: "nodes", content: "", tag: "B" };
    const selected = from(first, second);

    expect(selected).toEqual([first, second]);
    expect(from({ ...first, content: "https://a.example/typed" }, { ...second })).toBe(selected);
    expect(from({ ...first, tag: "Renamed" }, second)[0].tag).toBe("Renamed");
    expect(from(second, first).map((source) => source.id)).toEqual(["2", "1"]);
    expect(from(second).map((source) => source.id)).toEqual(["2"]);
    expect(from()).toEqual([]);
  });

  it("keeps the custom groups while only their filters and members change", () => {
    const select = (group: CustomProxyGroup) =>
      selectCustomGroupsWithoutAdvanced({ ...initialState, customProxyGroups: [group] });
    const group: CustomProxyGroup = { id: "media", name: "Media", emoji: "", groupType: "select" };
    const selected = select(group);

    expect(select({ ...group, advanced: { includeRegex: "HK" } })).toBe(selected);
    expect(select({ ...group, advanced: { extraMembers: [{ kind: "direct" }] } })).toBe(selected);
    for (const change of [{ name: "Video" }, { enabled: false }, { groupType: "fallback" as const }]) {
      select(group);
      expect(select({ ...group, ...change })[0]).toEqual({ ...group, ...change });
    }
  });
});

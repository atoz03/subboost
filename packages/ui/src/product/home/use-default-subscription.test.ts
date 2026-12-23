import { beforeEach, describe, expect, it, vi } from "vitest";

// Runs the hook outside a renderer: state and effects live in slots, and each render() call sees the latest state.
const hooks = vi.hoisted(() => {
  const bag = { index: 0, slots: [] as any[] };
  return {
    bag,
    useState: (initial: unknown) => {
      const index = bag.index++;
      const slot = (bag.slots[index] ??= { value: initial });
      return [slot.value, (next: unknown) => { slot.value = next; }];
    },
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const index = bag.index++;
      const previous = bag.slots[index];
      if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
      previous?.cleanup?.();
      bag.slots[index] = { deps, cleanup: effect() };
    },
  };
});
const mocks = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: hooks.useState,
  useEffect: hooks.useEffect,
}));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));

import { useConfigStore } from "@subboost/ui/store/config-store";
import { useUIStore } from "@subboost/ui/store/ui-store";
import { pickDefaultSubscriptionId, useDefaultSubscription } from "./use-default-subscription";

const SUBSCRIPTIONS = [
  { id: "older", updatedAt: "2026-12-01T00:00:00.000Z" },
  { id: "newest", updatedAt: "2026-12-20T00:00:00.000Z" },
];

type HookOptions = Parameters<typeof useDefaultSubscription>[0];

function makeOptions(overrides: Partial<HookOptions> & { search?: string } = {}): HookOptions {
  const { search = "", ...options } = overrides;
  return {
    authChecked: true,
    user: { id: "user-1", subscriptionCount: 2 },
    searchParams: new URLSearchParams(search),
    listSubscriptions: vi.fn(async () => SUBSCRIPTIONS),
    ...options,
  };
}

function useRenderedHook(options: HookOptions) {
  hooks.bag.index = 0;
  return useDefaultSubscription(options);
}

async function flushAsync() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function addNode() {
  useConfigStore.setState({ nodes: [{ name: "Node A", type: "ss", server: "a.example.com", port: 443 } as any] });
}

const leftover = { id: "older", token: "token", name: "Older", autoUpdateInterval: null, smartNodeMatchingEnabled: true };

describe("pickDefaultSubscriptionId", () => {
  it("prefers the primary subscription, then the one updated last", () => {
    expect(pickDefaultSubscriptionId(SUBSCRIPTIONS)).toBe("newest");
    expect(pickDefaultSubscriptionId([...SUBSCRIPTIONS].reverse())).toBe("newest");
    expect(pickDefaultSubscriptionId([...SUBSCRIPTIONS, { id: "primary", isPrimary: true }])).toBe("primary");
  });

  it("copes with missing dates and an empty list", () => {
    expect(pickDefaultSubscriptionId([{ id: "undated" }, { id: "invalid", updatedAt: "soon" }, ...SUBSCRIPTIONS])).toBe("newest");
    expect(pickDefaultSubscriptionId([{ id: "undated" }])).toBe("undated");
    expect(pickDefaultSubscriptionId([])).toBeNull();
  });
});

describe("useDefaultSubscription", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hooks.bag.slots = [];
    useConfigStore.getState().reset();
    useUIStore.setState({ editingSubscription: null, savedDraftSignature: null, unappliedInputCount: 0 });
  });

  it("finds the default subscription of a signed-in user on a plain home URL", async () => {
    const options = makeOptions();
    expect(useRenderedHook(options)).toEqual({
      defaultSubscriptionId: null,
      isFindingDefault: false,
      keepsEditingRecord: true,
    });
    expect(useRenderedHook(options).isFindingDefault).toBe(true);

    await flushAsync();
    expect(useRenderedHook(options)).toMatchObject({ defaultSubscriptionId: "newest", isFindingDefault: false });
    expect(options.listSubscriptions).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an edit URL", { search: "editSubscriptionId=older" }, false],
    ["the new-subscription URL", { search: "newSubscription=1" }, false],
    ["a visitor", { user: null }, false],
    ["a user without subscriptions", { user: { id: "user-1", subscriptionCount: 0 } }, false],
    ["an app that cannot list subscriptions", { listSubscriptions: undefined }, false],
    // Until the session is known, a record from an earlier visit has to stay.
    ["an unchecked session", { authChecked: false }, true],
  ])("does nothing for %s", async (_case, overrides, keepsEditingRecord) => {
    const options = makeOptions(overrides);
    useRenderedHook(options);
    await flushAsync();

    expect(useRenderedHook(options)).toEqual({
      defaultSubscriptionId: null,
      isFindingDefault: false,
      keepsEditingRecord,
    });
    if (options.listSubscriptions) expect(options.listSubscriptions).not.toHaveBeenCalled();
    expect(useUIStore.getState().savedDraftSignature).toBeNull();
  });

  it("keeps unsaved work and the subscription it belongs to", async () => {
    addNode();
    useUIStore.setState({ editingSubscription: leftover });
    const options = makeOptions();
    useRenderedHook(options);
    await flushAsync();

    expect(useRenderedHook(options)).toMatchObject({ defaultSubscriptionId: null, isFindingDefault: false });
    expect(useUIStore.getState()).toMatchObject({ editingSubscription: leftover, savedDraftSignature: null });
  });

  it.each([
    ["edits", addNode],
    ["settings", () => useConfigStore.getState().setDnsYaml("dns: {}")],
    ["dialog input", () => useUIStore.getState().changeUnappliedInputCount(1)],
  ])("does not overwrite %s made while the list is loading", async (_case, change) => {
    const options = makeOptions();
    useRenderedHook(options);
    change();
    await flushAsync();

    expect(useRenderedHook(options)).toMatchObject({ defaultSubscriptionId: null, isFindingDefault: false });
  });

  it("forgets the subscription being edited once it no longer exists", async () => {
    addNode();
    useUIStore.setState({ editingSubscription: { ...leftover, id: "deleted" } });
    useRenderedHook(makeOptions());
    await flushAsync();

    expect(useUIStore.getState().editingSubscription).toBeNull();
    expect(useConfigStore.getState().nodes).toHaveLength(1);
  });

  it("reports a failed lookup and leaves the editor alone", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    useUIStore.setState({ editingSubscription: leftover });
    const options = makeOptions({ listSubscriptions: vi.fn(async () => { throw new Error("服务暂不可用"); }) });
    useRenderedHook(options);
    await flushAsync();

    expect(useRenderedHook(options)).toMatchObject({ defaultSubscriptionId: null, isFindingDefault: false });
    expect(mocks.toast).toHaveBeenCalledWith({ title: "服务暂不可用", variant: "destructive" });
    expect(consoleError).toHaveBeenCalled();
    expect(useUIStore.getState().editingSubscription).toBe(leftover);

    hooks.bag.slots = [];
    useRenderedHook(makeOptions({ listSubscriptions: () => Promise.reject("offline") }));
    await flushAsync();
    expect(mocks.toast).toHaveBeenLastCalledWith({ title: "加载订阅失败", variant: "destructive" });
  });

  it("ignores a lookup that ends after the URL changed and looks again on return", async () => {
    let resolveList: (list: typeof SUBSCRIPTIONS) => void = () => {};
    const listSubscriptions = vi.fn(() => new Promise<typeof SUBSCRIPTIONS>((resolve) => { resolveList = resolve; }));
    const home = makeOptions({ listSubscriptions });
    const newSubscription = makeOptions({ listSubscriptions, search: "newSubscription=1" });

    useRenderedHook(home);
    useRenderedHook(newSubscription);
    resolveList(SUBSCRIPTIONS);
    await flushAsync();
    expect(useRenderedHook(newSubscription)).toMatchObject({ defaultSubscriptionId: null, isFindingDefault: false });

    useRenderedHook(home);
    resolveList(SUBSCRIPTIONS);
    await flushAsync();
    expect(useRenderedHook(home).defaultSubscriptionId).toBe("newest");

    // A subscription created in between must win over the one found earlier.
    useRenderedHook(newSubscription);
    expect(useRenderedHook(home).defaultSubscriptionId).toBeNull();
    resolveList([...SUBSCRIPTIONS, { id: "created", updatedAt: "2026-12-22T00:00:00.000Z" }]);
    await flushAsync();
    expect(useRenderedHook(home).defaultSubscriptionId).toBe("created");
    expect(listSubscriptions).toHaveBeenCalledTimes(3);
  });

  it("stays quiet when a lookup fails after the URL changed", async () => {
    let rejectList: (error: Error) => void = () => {};
    const listSubscriptions = vi.fn(() => new Promise<never>((_resolve, reject) => { rejectList = reject; }));
    useRenderedHook(makeOptions({ listSubscriptions }));
    useRenderedHook(makeOptions({ listSubscriptions, search: "newSubscription=1" }));
    rejectList(new Error("aborted"));
    await flushAsync();

    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

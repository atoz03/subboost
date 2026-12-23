import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  computeGeneratedYamlResult: vi.fn(),
}));

vi.mock("./config-store/generated-yaml", () => ({
  computeGeneratedYamlResult: mocks.computeGeneratedYamlResult,
}));

function createMemoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    clear: vi.fn(() => values.clear()),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    key: vi.fn((index: number) => Array.from(values.keys())[index] ?? null),
    removeItem: vi.fn((key: string) => values.delete(key)),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  } as unknown as Storage;
}

async function loadStore(storage = createMemoryStorage()) {
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { localStorage: storage });
  const mod = await import("./config-store");
  return { ...mod, storage };
}

describe("useConfigStore", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    mocks.computeGeneratedYamlResult.mockImplementation((state: any) => ({
      yaml: `yaml:${state.dnsYaml || ""}`,
      error: state.dnsYaml === "bad" ? "bad yaml" : null,
    }));
  });

  it("wires generated YAML updates through store actions", async () => {
    const { useConfigStore } = await loadStore();

    useConfigStore.getState().setDnsYaml("dns: {}");

    expect(mocks.computeGeneratedYamlResult).toHaveBeenCalledWith(
      expect.objectContaining({ dnsYaml: "dns: {}" })
    );
    expect(useConfigStore.getState()).toMatchObject({
      dnsYaml: "dns: {}",
      generatedYaml: "yaml:dns: {}",
      generatedYamlError: null,
    });

    useConfigStore.getState().setDnsYaml("bad");
    expect(useConfigStore.getState()).toMatchObject({
      generatedYaml: "yaml:bad",
      generatedYamlError: "bad yaml",
    });
  }, 15_000);

  describe("while typing", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("stores every key at once and generates once after a pause", async () => {
      const { useConfigStore } = await loadStore();
      vi.useFakeTimers();

      for (const text of ["d", "dn", "dns"]) {
        vi.advanceTimersByTime(200);
        useConfigStore.getState().setDnsYaml(text, { typing: true });
        expect(useConfigStore.getState()).toMatchObject({ dnsYaml: text, generatedYaml: "" });
      }
      expect(mocks.computeGeneratedYamlResult).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      expect(mocks.computeGeneratedYamlResult).toHaveBeenCalledTimes(1);
      expect(useConfigStore.getState().generatedYaml).toBe("yaml:dns");
    });

    it("covers the filters of built-in and custom groups", async () => {
      const { useConfigStore } = await loadStore();
      const state = useConfigStore.getState();
      state.addCustomProxyGroup({ name: "Media", emoji: "", groupType: "select" });
      const groupId = useConfigStore.getState().customProxyGroups[0].id;
      mocks.computeGeneratedYamlResult.mockClear();
      vi.useFakeTimers();

      state.updateProxyGroupAdvanced("auto", { includeRegex: "HK" }, { typing: true });
      state.updateCustomProxyGroup(groupId, { advanced: { excludeRegex: "US" } }, { typing: true });

      expect(useConfigStore.getState().proxyGroupAdvanced.auto).toEqual({ includeRegex: "HK" });
      expect(useConfigStore.getState().customProxyGroups[0].advanced).toEqual({ excludeRegex: "US" });
      expect(mocks.computeGeneratedYamlResult).not.toHaveBeenCalled();
      vi.advanceTimersByTime(250);
      expect(mocks.computeGeneratedYamlResult).toHaveBeenCalledTimes(1);
    });

    it("catches up before another edit, which may look up names in the generated configuration", async () => {
      const { useConfigStore } = await loadStore();
      const generatedYamlAtEdit: string[] = [];
      mocks.computeGeneratedYamlResult.mockImplementation((state: any) => {
        generatedYamlAtEdit.push(state.generatedYaml);
        return { yaml: `yaml:${state.dnsYaml}:${state.mixedPort}`, error: null };
      });
      vi.useFakeTimers();
      useConfigStore.getState().setMixedPort(1);

      useConfigStore.getState().setDnsYaml("typed", { typing: true });
      useConfigStore.getState().setMixedPort(2);
      expect(generatedYamlAtEdit.at(-1)).toBe("yaml:typed:1");
      expect(useConfigStore.getState().generatedYaml).toBe("yaml:typed:2");

      vi.advanceTimersByTime(1000);
      expect(mocks.computeGeneratedYamlResult).toHaveBeenCalledTimes(3);
    });
  });

  it("switches config draft storage scopes and regenerates restored drafts", async () => {
    const storage = createMemoryStorage({
      "subboost-config:user:u1": JSON.stringify({
        state: {
          template: "full",
          dnsYaml: "persisted dns",
          hiddenProxyGroups: ["ai", "ai", "", 123],
          cnIpNoResolve: false,
        },
        version: 11,
      }),
    });
    const { setConfigDraftUserScope, useConfigStore } = await loadStore(storage);

    setConfigDraftUserScope("u1");

    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:user:u1");
    expect(useConfigStore.getState()).toMatchObject({
      template: "full",
      dnsYaml: "persisted dns",
      hiddenProxyGroups: ["ai"],
      cnIpNoResolve: false,
      generatedYaml: "yaml:persisted dns",
    });
    expect(mocks.computeGeneratedYamlResult).toHaveBeenCalledWith(
      expect.objectContaining({ dnsYaml: "persisted dns" })
    );
  });

  it("drops stale draft versions instead of migrating legacy dnsYaml defaults", async () => {
    const storage = createMemoryStorage({
      "subboost-config:user:u1": JSON.stringify({
        state: {
          template: "full",
          dnsYaml: "legacy base config",
        },
        version: 8,
      }),
    });
    const { setConfigDraftUserScope, useConfigStore } = await loadStore(storage);

    setConfigDraftUserScope("u1");

    expect(useConfigStore.getState()).toMatchObject({
      template: "minimal",
    });
    expect(useConfigStore.getState().dnsYaml).not.toBe("legacy base config");
  });

  it("does not reset the draft when switching to the current scope", async () => {
    const storage = createMemoryStorage();
    const { setConfigDraftUserScope, useConfigStore } = await loadStore(storage);

    setConfigDraftUserScope(null);

    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:guest");
    expect(mocks.computeGeneratedYamlResult).not.toHaveBeenCalled();
  });

  it("ignores scope switches when browser storage is unavailable", async () => {
    const { setConfigDraftUserScope, useConfigStore } = await loadStore();
    const prevName = useConfigStore.persist.getOptions().name;

    vi.unstubAllGlobals();
    setConfigDraftUserScope("u2");

    expect(useConfigStore.persist.getOptions().name).toBe(prevName);
  });

  it.each(["methods", "getter"])("keeps drafts editable and account scopes isolated when storage %s throws", async (kind) => {
    const storage = createMemoryStorage();
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.mocked(storage[method]).mockImplementation(() => { throw new Error("storage unavailable"); });
    }
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("window", kind === "getter" ? {
      get localStorage() { throw new Error("storage getter unavailable"); },
    } : { localStorage: storage });
    const { useConfigStore, setConfigDraftUserScope } = await import("./config-store");

    expect(useConfigStore.persist.hasHydrated()).toBe(true);
    useConfigStore.getState().setDnsYaml("guest draft");
    expect(useConfigStore.getState().generatedYaml).toBe("yaml:guest draft");
    expect(() => setConfigDraftUserScope("u1")).not.toThrow();
    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:user:u1");
    expect(useConfigStore.getState().dnsYaml).not.toBe("guest draft");
    useConfigStore.getState().setDnsYaml("user draft");
    setConfigDraftUserScope("u1");
    expect(useConfigStore.getState().generatedYaml).toBe("yaml:user draft");
    setConfigDraftUserScope("u2");
    expect(useConfigStore.getState().dnsYaml).not.toBe("user draft");
    setConfigDraftUserScope(null);
    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:guest");
    expect(() => useConfigStore.persist.clearStorage()).not.toThrow();
    useConfigStore.getState().setDnsYaml("editable again");
    expect(useConfigStore.getState().generatedYaml).toBe("yaml:editable again");
  });

  it("does not conceal generation errors behind storage failure handling", async () => {
    const { useConfigStore } = await loadStore();
    mocks.computeGeneratedYamlResult.mockImplementationOnce(() => { throw new Error("generation failed"); });

    expect(() => useConfigStore.getState().setDnsYaml("draft")).toThrow("generation failed");
  });
});

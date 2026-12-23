import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const useConfigStore = vi.fn() as any;
  const bag = {
    storeState: {} as any,
    interactions: {
      configDownloaded: vi.fn(),
      configGenerated: vi.fn(),
      sourceImported: vi.fn(),
    },
  };
  useConfigStore.getState = vi.fn(() => bag.storeState);

  return {
    bag,
    toast: vi.fn(),
    useConfigStore,
    useProductInteractionAdapter: vi.fn(() => bag.interactions),
    useCallback: vi.fn((callback: unknown) => callback),
  };
});

vi.mock("react", () => ({
  useCallback: mocks.useCallback,
}));

vi.mock("@subboost/ui/product/interactions", () => ({
  useProductInteractionAdapter: mocks.useProductInteractionAdapter,
}));

vi.mock("@subboost/core/time/beijing", () => ({
  getCompactDateStampInBeijing: () => "20260606",
}));

vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: mocks.useConfigStore,
}));

vi.mock("@subboost/ui/components/ui/toaster", () => ({
  toast: mocks.toast,
}));

import { useHomeActions } from "./use-home-actions";

function makeSource(overrides: Record<string, unknown> = {}) {
  return {
    id: "source-1",
    type: "yaml",
    content: "proxies: []",
    parsed: false,
    parsing: false,
    ...overrides,
  } as any;
}

function setStoreState(overrides: Record<string, unknown> = {}) {
  mocks.bag.storeState = {
    sources: [],
    nodes: [],
    template: "full",
    appliedTemplateId: "template-1",
    customRules: [],
    customProxyGroups: [],
    dnsYaml: "",
    listenerPorts: {},
    generatedYaml: "mode: rule",
    generatedYamlError: null,
    clearNodes: vi.fn(),
    parseMultipleSources: vi.fn(async () => undefined),
    generateConfig: vi.fn(() => "mode: changed"),
    ...overrides,
  };
}

function useRenderedHook(recordConfigDownload = vi.fn()) {
  return useHomeActions({ recordConfigDownload });
}

describe("useHomeActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setStoreState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("downloads generated YAML and records the interaction", () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const anchor = { href: "", download: "", style: { display: "" }, click };
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const createObjectURL = vi.fn(() => "blob:config");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("document", {
      body: { appendChild, removeChild },
      createElement: vi.fn(() => anchor),
    });
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    // The preview may be a few keystrokes behind; the download must not be.
    setStoreState({
      nodes: [{ name: "Node A" }, { name: "Node B" }],
      template: "minimal",
      generatedYaml: "mode: previewed",
      generateConfig: vi.fn(() => "mode: latest"),
    });

    const recordConfigDownload = vi.fn();
    const { handleDownload } = useRenderedHook(recordConfigDownload);

    handleDownload("quick");
    expect(recordConfigDownload).toHaveBeenCalledWith("template-1");
    expect(mocks.bag.interactions.configDownloaded).toHaveBeenCalledWith({
      mode: "quick",
      nodeCount: 2,
      templateType: "minimal",
    });
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(File));
    const [file] = createObjectURL.mock.calls[0] as unknown as [File];
    expect(file.size).toBe("mode: latest".length);
    expect(anchor).toEqual(expect.objectContaining({
      href: "blob:config",
      download: "clash-config-20260606.yaml",
    }));
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(click).toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(removeChild).toHaveBeenCalledWith(anchor);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:config");
  });

  it("skips downloads when there is nothing to generate or the config is invalid", () => {
    const recordConfigDownload = vi.fn();
    // Generation returns no text in both cases.
    setStoreState({ generatedYaml: "mode: previewed", generateConfig: vi.fn(() => "") });

    useRenderedHook(recordConfigDownload).handleDownload("quick");

    expect(recordConfigDownload).not.toHaveBeenCalled();
    expect(mocks.bag.interactions.configDownloaded).not.toHaveBeenCalled();
  });

  it("generates from existing nodes without re-importing pending sources", async () => {
    const generateConfig = vi.fn(() => "after");
    const parseMultipleSources = vi.fn();
    setStoreState({
      generatedYaml: "before",
      nodes: [{ name: "Node A" }],
      sources: [makeSource()],
      generateConfig,
      parseMultipleSources,
    });

    await useRenderedHook().handleGenerate("advanced");

    expect(generateConfig).toHaveBeenCalled();
    expect(parseMultipleSources).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith({
      title: "已生成配置（存在待导入源）",
      description: "当前配置仅基于已导入的节点生成。请先点击每条源右侧 ✅ 导入，再重新生成配置。",
      variant: "info",
    });
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "advanced", result: "success" })
    );
  });

  it("generates from existing nodes when there are no pending imports", async () => {
    setStoreState({
      sources: [
        makeSource({ content: "proxies: []", parsed: true, lastParsedContent: "proxies: []" }),
        makeSource({ id: "empty", content: "   ", parsed: true }),
      ],
      nodes: [{ name: "Node A" }, { name: "Node B" }],
      customRules: [{ id: "rule-1" }],
      customProxyGroups: [{ id: "group-1" }],
      dnsYaml: "nameserver: []",
      listenerPorts: { mixed: 7890, invalid: "7891" },
      generatedYaml: "before",
      generateConfig: vi.fn(() => "after"),
    });

    await useRenderedHook().handleGenerate("quick");

    expect(mocks.toast).toHaveBeenCalledWith({ title: "已生成配置", variant: "success" });
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith({
      mode: "quick",
      result: "success",
      sourceCount: 1,
      nodeCount: 2,
      templateType: "full",
      hasCustomRules: true,
      hasCustomProxyGroups: true,
      hasDnsYaml: true,
      hasListenerPorts: true,
    });

    mocks.toast.mockClear();
    setStoreState({
      generatedYaml: "same",
      nodes: [{ name: "Node A" }],
      sources: [makeSource({ content: "proxies: []", parsed: true, lastParsedContent: "proxies: []" })],
      generateConfig: vi.fn(() => "same"),
    });
    await useRenderedHook().handleGenerate("advanced");

    expect(mocks.toast).toHaveBeenCalledWith({ title: "配置未变化", variant: "info" });
  });

  it("shows validation feedback when generation reports an error", async () => {
    setStoreState({
      nodes: [{ name: "Node A" }],
      generatedYamlError: "dns yaml invalid",
      generateConfig: vi.fn(() => "after"),
    });

    await useRenderedHook().handleGenerate("quick");

    expect(mocks.toast).toHaveBeenCalledWith({
      title: "基础和 DNS 配置有错误",
      description: "dns yaml invalid",
      variant: "destructive",
    });
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "quick", result: "validationError" })
    );
  });

  it("imports pending sources, tracks source results, and reports imported node count", async () => {
    const pendingSources = [
      makeSource({ id: "success-source" }),
      makeSource({ id: "runtime-source" }),
      makeSource({ id: "validation-source" }),
    ];
    const parseMultipleSources = vi.fn(async () => {
      mocks.bag.storeState.sources = [
        makeSource({ id: "success-source", parsed: true, nodeCount: 2, useProxyProviders: true }),
        makeSource({ id: "runtime-source", error: "fetch failed" }),
        makeSource({ id: "validation-source" }),
      ];
      mocks.bag.storeState.nodes = [{ name: "Node A" }, { name: "Node B" }];
    });
    const clearNodes = vi.fn();
    setStoreState({ sources: pendingSources, parseMultipleSources, clearNodes });

    await useRenderedHook().handleGenerate("quick");

    expect(clearNodes).toHaveBeenCalled();
    expect(parseMultipleSources).toHaveBeenCalledWith(pendingSources);
    expect(mocks.bag.interactions.sourceImported).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "quick",
        result: "success",
        nodeCount: 2,
        usesProxyProvider: true,
      })
    );
    expect(mocks.bag.interactions.sourceImported).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "quick", result: "runtimeError" })
    );
    expect(mocks.bag.interactions.sourceImported).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "quick", result: "validationError" })
    );
    expect(mocks.toast).toHaveBeenCalledWith({
      title: "已导入并生成配置（2 节点）",
      variant: "success",
    });
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "quick", result: "success" })
    );
  });

  it("reports empty imports and failed imports", async () => {
    const pendingSource = makeSource({ id: "pending-source" });
    const parseWithoutNodes = vi.fn(async () => {
      mocks.bag.storeState.sources = [makeSource({ id: "pending-source", parsed: false })];
      mocks.bag.storeState.nodes = [];
    });
    setStoreState({ sources: [pendingSource], parseMultipleSources: parseWithoutNodes });
    await useRenderedHook().handleGenerate("quick");

    expect(mocks.toast).toHaveBeenCalledWith({ title: "未解析到有效节点", variant: "warning" });
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "quick", result: "runtimeError" })
    );

    const failedImport = vi.fn(async () => {
      mocks.bag.storeState.sources = [makeSource({ id: "pending-source", content: "   " })];
      throw new Error("fetch failed");
    });
    setStoreState({ sources: [pendingSource], parseMultipleSources: failedImport });
    await expect(useRenderedHook().handleGenerate("advanced")).rejects.toThrow("fetch failed");

    expect(mocks.bag.interactions.sourceImported).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "advanced", result: "noInput" })
    );
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "advanced", result: "runtimeError" })
    );
  });

  it("reports no input when generating an empty draft", async () => {
    const generateConfig = vi.fn(() => "mode: rule");
    setStoreState({
      generatedYaml: "mode: rule",
      sources: [makeSource({ content: "   ", parsed: false })],
      generateConfig,
    });

    await useRenderedHook().handleGenerate("advanced");

    expect(generateConfig).toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith({ title: "配置未变化", variant: "info" });
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "advanced", result: "noInput" })
    );
  });

  it("generates a config from existing source content even when no source is pending", async () => {
    const source = makeSource({ parsed: true, lastParsedContent: "proxies: []" });
    const generateConfig = vi.fn(() => "mode: changed");
    setStoreState({ generatedYaml: "mode: old", sources: [source], generateConfig });

    await useRenderedHook().handleGenerate("quick");

    expect(generateConfig).toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith({ title: "已生成配置", variant: "success" });
    expect(mocks.bag.interactions.configGenerated).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "quick", result: "success" })
    );
  });
});

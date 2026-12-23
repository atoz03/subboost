import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  captures: {} as Record<string, any>,
  clearUser: vi.fn(),
  configSetState: vi.fn(),
  configState: {} as Record<string, any>,
  consumeAuthConfigHandoff: vi.fn(),
  defaultSubscription: {} as Record<string, any>,
  editSubscriptionId: null as string | null,
  fetchUser: vi.fn(),
  generateConfig: vi.fn(),
  handleAcceptSaveRequirement: vi.fn(),
  handleDownload: vi.fn(),
  handleGenerate: vi.fn(),
  isDraftUnchanged: vi.fn(),
  isLoadingSubscription: false,
  loadSubscription: vi.fn(),
  setConfigDraftUserScope: vi.fn(),
  setCopied: vi.fn(),
  setEditingSubscription: vi.fn(),
  setSaveRequirementDialog: vi.fn(),
  setSources: vi.fn(),
  setSubscriptionName: vi.fn(),
  setSubscriptionUrl: vi.fn(),
  user: { id: "user-1", aiAssistantEnabled: true } as any,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffect: (effect: () => void | (() => void)) => {
      effect();
    },
  };
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (key: string) => (key === "editSubscriptionId" ? mocks.editSubscriptionId : null),
  }),
}));

vi.mock("@subboost/ui/store/config-store", () => {
  const useConfigStore = (selector: (state: any) => unknown) => selector(mocks.configState);
  (useConfigStore as any).setState = mocks.configSetState;
  (useConfigStore as any).getState = () => ({ generateConfig: mocks.generateConfig });
  return {
    setConfigDraftUserScope: mocks.setConfigDraftUserScope,
    useConfigStore,
  };
});

vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({
  consumeAuthConfigHandoff: mocks.consumeAuthConfigHandoff,
}));

vi.mock("@subboost/ui/store/user-store", () => ({
  useUserStore: (selector: (state: any) => unknown) =>
    selector({ user: mocks.user, fetchUser: mocks.fetchUser, clearUser: mocks.clearUser }),
}));

vi.mock("@subboost/ui/store/ui-store", () => ({
  useUIStore: (selector: (state: any) => unknown) =>
    selector({
      editingSubscription: { id: "sub-1", name: "Existing" },
      setEditingSubscription: mocks.setEditingSubscription,
    }),
}));

vi.mock("@subboost/ui/product/home/unsaved-prompt", () => ({
  isDraftUnchanged: mocks.isDraftUnchanged,
}));

vi.mock("@subboost/ui/product/home/use-subscription-link", () => ({
  useSubscriptionLink: vi.fn((props: any) => {
    mocks.captures.subscriptionLink = props;
    return {
      saveRequirementDialog: true,
      setSaveRequirementDialog: mocks.setSaveRequirementDialog,
      handleAcceptSaveRequirement: mocks.handleAcceptSaveRequirement,
      setSubscriptionName: mocks.setSubscriptionName,
      setSubscriptionUrl: mocks.setSubscriptionUrl,
      setCopied: mocks.setCopied,
    };
  }),
}));

vi.mock("@subboost/ui/product/home/use-clean-new-subscription-intent", () => ({
  useCleanNewSubscriptionIntent: vi.fn((props: any) => {
    mocks.captures.cleanIntent = props;
  }),
}));

vi.mock("@subboost/ui/product/home/use-default-subscription", () => ({
  useDefaultSubscription: vi.fn((props: any) => {
    mocks.captures.defaultSubscription = props;
    return mocks.defaultSubscription;
  }),
}));

vi.mock("@subboost/ui/product/home/use-editing-subscription-loader", () => ({
  useEditingSubscriptionLoader: vi.fn((props: any) => {
    mocks.captures.editingLoader = props;
    return mocks.isLoadingSubscription;
  }),
}));

vi.mock("@subboost/ui/product/home/use-home-actions", () => ({
  useHomeActions: vi.fn((props: any) => {
    mocks.captures.homeActions = props;
    return {
      handleDownload: mocks.handleDownload,
      handleGenerate: mocks.handleGenerate,
    };
  }),
}));

vi.mock("@subboost/ui/product/api-adapter", () => ({
  ProductApiAdapterProvider: ({ adapter, children }: React.PropsWithChildren<{ adapter?: unknown }>) => {
    mocks.captures.productApiAdapter = adapter;
    return React.createElement(React.Fragment, null, children);
  },
}));

vi.mock("@subboost/ui/product/interactions", () => ({
  ProductInteractionAdapterProvider: ({ adapter, children }: React.PropsWithChildren<{ adapter?: unknown }>) => {
    mocks.captures.interactions = adapter;
    return React.createElement(React.Fragment, null, children);
  },
}));

vi.mock("@subboost/ui/product/home/home-layout", () => ({
  HomeLayout: (props: any) => {
    mocks.captures.homeLayout = props;
    return React.createElement("section", null, props.noticeSlot, props.saveRequirementSlot);
  },
}));

import { HomeSurface } from "./home-surface";

describe("HomeSurface", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.captures = {};
    mocks.user = { id: "user-1", aiAssistantEnabled: true };
    mocks.configState = {
      generatedYaml: "proxies: []",
      generatedYamlError: null,
      isLoading: false,
      sources: [{ id: "s1", type: "url", content: "https://example.com/sub" }],
      setSources: mocks.setSources,
    };
    mocks.defaultSubscription = { defaultSubscriptionId: null, isFindingDefault: false, keepsEditingRecord: false };
    mocks.editSubscriptionId = "sub-1";
    mocks.isLoadingSubscription = false;
    mocks.fetchUser.mockResolvedValue(undefined);
    mocks.consumeAuthConfigHandoff.mockReturnValue(null);
  });

  async function flushAsync() {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  }

  it("wires product adapters, home hooks, layout slots, and auth effects", async () => {
    const productApi = { sourceImport: { importSource: vi.fn() } };
    const interactions = { sourceAdded: vi.fn() };
    const adapter = {
      productApi,
      interactions,
      subscription: { loginHref: "/login" },
      loadSubscription: mocks.loadSubscription,
      listSubscriptions: vi.fn(),
      loginHref: "/service-login",
      recordConfigDownload: vi.fn(),
      onConfigImport: vi.fn(),
      onConfigExport: vi.fn(),
      renderNotice: ({ user, showAiColumn }: any) => `notice:${user.id}:${showAiColumn}`,
      renderAnnouncement: vi.fn(),
      renderSaveRequirementDialog: ({ open }: any) => `save:${open}`,
    };

    const html = renderToStaticMarkup(React.createElement(HomeSurface, { adapter }));
    await flushAsync();

    expect(html).toContain("notice:user-1:true");
    expect(html).toContain("save:true");
    expect(mocks.captures.productApiAdapter).toBe(productApi);
    expect(mocks.captures.interactions).toBe(interactions);
    expect(mocks.captures.homeActions).toEqual({ recordConfigDownload: adapter.recordConfigDownload });
    expect(mocks.captures.subscriptionLink).toMatchObject({
      user: mocks.user,
      subscriptionAdapter: adapter.subscription,
      editingSubscription: { id: "sub-1", name: "Existing" },
    });
    expect(mocks.captures.defaultSubscription).toMatchObject({
      authChecked: false,
      user: mocks.user,
      listSubscriptions: adapter.listSubscriptions,
    });
    expect(mocks.captures.cleanIntent).toMatchObject({
      authChecked: false,
      setCopied: mocks.setCopied,
      setEditingSubscription: mocks.setEditingSubscription,
    });
    expect(mocks.captures.editingLoader).toMatchObject({
      editSubscriptionId: "sub-1",
      hasEditingSubscription: true,
      loginHref: "/service-login",
      loadSubscription: mocks.loadSubscription,
      // Opening an edit link is an explicit choice, so it may replace the draft.
      canReplaceDraft: undefined,
    });
    expect(mocks.captures.homeLayout).toMatchObject({
      showAiColumn: true,
      editSubscriptionId: "sub-1",
      hasGeneratedConfig: true,
      hasValidSources: true,
      handleGenerate: mocks.handleGenerate,
      handleDownload: mocks.handleDownload,
      onConfigImport: adapter.onConfigImport,
      onConfigExport: adapter.onConfigExport,
    });
    expect(mocks.fetchUser).toHaveBeenCalled();
    expect(mocks.setConfigDraftUserScope).toHaveBeenCalledWith("user-1");
    expect(mocks.consumeAuthConfigHandoff).toHaveBeenCalled();
    expect(mocks.configSetState).not.toHaveBeenCalled();
    expect(mocks.captures.cleanIntent.authChecked).toBe(false);
  });

  it("uses subscription login fallback and skips handoff when no user is signed in", async () => {
    mocks.user = null;
    mocks.fetchUser.mockRejectedValueOnce(new Error("offline"));
    const adapter = {
      subscription: { loginHref: "/subscription-login" },
      renderNotice: ({ user, showAiColumn }: any) => `notice:${String(user)}:${showAiColumn}`,
    };

    const html = renderToStaticMarkup(React.createElement(HomeSurface, { adapter }));
    await flushAsync();

    expect(html).toContain("notice:null:false");
    expect(mocks.captures.editingLoader.loginHref).toBe("/subscription-login");
    expect(mocks.setConfigDraftUserScope).toHaveBeenCalledWith(null);
    expect(mocks.consumeAuthConfigHandoff).not.toHaveBeenCalled();
    expect(mocks.configSetState).not.toHaveBeenCalled();
  });

  it("opens the default subscription on a plain home URL without overwriting changes", () => {
    mocks.editSubscriptionId = null;
    mocks.isLoadingSubscription = true;
    mocks.defaultSubscription = { defaultSubscriptionId: "sub-default", isFindingDefault: false, keepsEditingRecord: true };

    renderToStaticMarkup(React.createElement(HomeSurface, { adapter: { loadSubscription: mocks.loadSubscription } }));

    expect(mocks.captures.editingLoader).toMatchObject({
      editSubscriptionId: "sub-default",
      hasEditingSubscription: false,
      canReplaceDraft: mocks.isDraftUnchanged,
    });
    expect(mocks.captures.homeLayout).toMatchObject({
      editSubscriptionId: "sub-default",
      isLoadingEditingSubscription: true,
    });
  });

  it("shows progress while the default subscription is looked up", () => {
    mocks.editSubscriptionId = null;
    mocks.defaultSubscription = { defaultSubscriptionId: null, isFindingDefault: true, keepsEditingRecord: true };

    renderToStaticMarkup(React.createElement(HomeSurface));

    expect(mocks.captures.editingLoader).toMatchObject({ editSubscriptionId: null, hasEditingSubscription: false });
    // The subscription still open from an earlier visit keeps its editing mode.
    expect(mocks.captures.homeLayout).toMatchObject({ editSubscriptionId: "sub-1", isLoadingEditingSubscription: true });
  });

  it("lets the loader drop a leftover editing record when no default subscription applies", () => {
    mocks.editSubscriptionId = null;
    // Set until the loader's effect has run after leaving an edit URL.
    mocks.isLoadingSubscription = true;

    renderToStaticMarkup(React.createElement(HomeSurface));

    expect(mocks.captures.editingLoader).toMatchObject({ editSubscriptionId: null, hasEditingSubscription: true });
    expect(mocks.captures.homeLayout).toMatchObject({ editSubscriptionId: null, isLoadingEditingSubscription: false });
  });

  it.each([
    [{ generatedYaml: "" }, { hasGeneratedConfig: false }],
    [{ generatedYamlError: "dns is invalid" }, { hasGeneratedConfig: false }],
    [{ sources: [{ id: "s1", type: "url", content: "  " }], isLoading: true }, { hasValidSources: false, configLoading: true }],
  ])("derives what the page shows from the config store (%j)", (state, expected) => {
    Object.assign(mocks.configState, state);
    renderToStaticMarkup(React.createElement(HomeSurface));
    expect(mocks.captures.homeLayout).toMatchObject(expected);
  });

  it("restores captured auth handoff config for signed-in users", () => {
    mocks.consumeAuthConfigHandoff.mockReturnValueOnce({ nodes: [{ name: "Restored" }], generatedYaml: "old" });

    renderToStaticMarkup(React.createElement(HomeSurface));

    expect(mocks.configSetState).toHaveBeenCalledWith(expect.any(Function));
    const updated = mocks.configSetState.mock.calls[0][0]({ previous: true });
    expect(updated).toEqual(expect.objectContaining({
      previous: true,
      nodes: [{ name: "Restored" }],
      parseErrors: [],
      isLoading: false,
      generatedYaml: "",
      generatedYamlError: null,
      history: [],
      historyIndex: -1,
    }));
    expect(mocks.generateConfig).toHaveBeenCalled();
  });
});

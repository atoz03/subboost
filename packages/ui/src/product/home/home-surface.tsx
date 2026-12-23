"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { setConfigDraftUserScope, useConfigStore } from "@subboost/ui/store/config-store";
import { consumeAuthConfigHandoff } from "@subboost/ui/store/config-store/auth-handoff";
import { useUserStore, type User } from "@subboost/ui/store/user-store";
import { useUIStore } from "@subboost/ui/store/ui-store";
import { HomeLayout } from "@subboost/ui/product/home/home-layout";
import { useHomeActions } from "@subboost/ui/product/home/use-home-actions";
import { isDraftUnchanged } from "@subboost/ui/product/home/unsaved-prompt";
import { useCleanNewSubscriptionIntent } from "@subboost/ui/product/home/use-clean-new-subscription-intent";
import {
  useDefaultSubscription,
  type HomeSubscriptionListItem,
} from "@subboost/ui/product/home/use-default-subscription";
import { useEditingSubscriptionLoader } from "@subboost/ui/product/home/use-editing-subscription-loader";
import { useSubscriptionLink, type HomeSubscriptionAdapter } from "@subboost/ui/product/home/use-subscription-link";
import { ProductApiAdapterProvider, type ProductApiAdapter } from "@subboost/ui/product/api-adapter";
import {
  ProductInteractionAdapterProvider,
  type ProductInteractionAdapter,
} from "@subboost/ui/product/interactions";

type AnnouncementContext = {
  placement: "home" | "advanced";
  authChecked: boolean;
  user: User | null;
};

type SaveRequirementDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAccept: () => void;
};

export type HomeSurfaceAdapter = {
  productApi?: ProductApiAdapter;
  interactions?: ProductInteractionAdapter;
  subscription?: HomeSubscriptionAdapter;
  loadSubscription?: (id: string) => Promise<Response>;
  /** With it, the home page opens the default subscription of a signed-in user instead of an empty editor. */
  listSubscriptions?: () => Promise<HomeSubscriptionListItem[]>;
  loginHref?: string;
  recordConfigDownload?: (templateId: string | null) => void;
  onAuthenticatedUserReady?: (context: { user: User }) => void;
  renderNotice?: (context: { user: User | null; showAiColumn: boolean }) => React.ReactNode;
  renderAnnouncement?: (context: AnnouncementContext) => React.ReactNode;
  renderSaveRequirementDialog?: (props: SaveRequirementDialogProps) => React.ReactNode;
  onConfigImport?: () => void;
  onConfigExport?: () => void;
};

type Props = {
  adapter?: HomeSurfaceAdapter;
};

function HomeSurfaceInner({ adapter }: Props) {
  // Only what this component renders. The config itself is read where it is edited, shown or saved.
  const hasGeneratedConfig = useConfigStore((state) => Boolean(state.generatedYaml) && !state.generatedYamlError);
  const configLoading = useConfigStore((state) => state.isLoading);
  const hasValidSources = useConfigStore((state) => state.sources.some((source) => source.content.trim()));
  const setStoreSources = useConfigStore((state) => state.setSources);
  const user = useUserStore((state) => state.user);
  const fetchUser = useUserStore((state) => state.fetchUser);
  const clearUser = useUserStore((state) => state.clearUser);
  const userId = user?.id ?? null;
  const editingSubscription = useUIStore((state) => state.editingSubscription);
  const setEditingSubscription = useUIStore((state) => state.setEditingSubscription);
  const searchParams = useSearchParams();
  const editSubscriptionId = searchParams.get("editSubscriptionId");

  const showAiColumn = Boolean(user?.aiAssistantEnabled);
  const [authChecked, setAuthChecked] = React.useState(false);

  const subscription = useSubscriptionLink({
    authChecked,
    user,
    fetchUser,
    clearUser,
    subscriptionAdapter: adapter?.subscription,
    editingSubscription,
    setEditingSubscription,
  });
  const { setSubscriptionName, setSubscriptionUrl, setCopied } = subscription;

  React.useEffect(() => {
    let cancelled = false;
    fetchUser()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAuthChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchUser]);

  React.useEffect(() => {
    setConfigDraftUserScope(userId);
    if (!userId) return;

    const handoff = consumeAuthConfigHandoff();
    if (!handoff) return;

    useConfigStore.setState((state) => ({
      ...state,
      ...handoff,
      parseErrors: [],
      isLoading: false,
      generatedYaml: "",
      generatedYamlError: null,
      history: [],
      historyIndex: -1,
    }));
    useConfigStore.getState().generateConfig();
  }, [userId]);

  React.useEffect(() => {
    if (!authChecked || !user) return;
    adapter?.onAuthenticatedUserReady?.({ user });
  }, [adapter, authChecked, user]);

  useCleanNewSubscriptionIntent({
    authChecked,
    searchParams,
    setCopied,
    setEditingSubscription,
    setSubscriptionName,
    setSubscriptionUrl,
  });

  const { defaultSubscriptionId, isFindingDefault, keepsEditingRecord } = useDefaultSubscription({
    authChecked,
    user,
    searchParams,
    listSubscriptions: adapter?.listSubscriptions,
  });
  const openSubscriptionId = editSubscriptionId ?? defaultSubscriptionId;

  const isLoadingSubscription = useEditingSubscriptionLoader({
    editSubscriptionId: openSubscriptionId,
    hasEditingSubscription: Boolean(editingSubscription) && !keepsEditingRecord,
    userId,
    authChecked,
    loadSubscription: adapter?.loadSubscription,
    canReplaceDraft: editSubscriptionId ? undefined : isDraftUnchanged,
    loginHref: adapter?.loginHref ?? adapter?.subscription?.loginHref,
    setCopied,
    setEditingSubscription,
    setStoreSources,
    setSubscriptionName,
    setSubscriptionUrl,
  });

  const { handleDownload, handleGenerate } = useHomeActions({
    recordConfigDownload: adapter?.recordConfigDownload,
  });

  return (
    <HomeLayout
      showAiColumn={showAiColumn}
      user={user}
      authChecked={authChecked}
      editingSubscription={editingSubscription}
      isLoadingEditingSubscription={isFindingDefault || (isLoadingSubscription && Boolean(openSubscriptionId))}
      editSubscriptionId={openSubscriptionId ?? (keepsEditingRecord && editingSubscription ? editingSubscription.id : null)}
      hasGeneratedConfig={hasGeneratedConfig}
      configLoading={configLoading}
      hasValidSources={hasValidSources}
      handleGenerate={handleGenerate}
      handleDownload={handleDownload}
      subscription={subscription}
      noticeSlot={adapter?.renderNotice?.({ user, showAiColumn })}
      renderAnnouncement={adapter?.renderAnnouncement}
      saveRequirementSlot={adapter?.renderSaveRequirementDialog?.({
        open: subscription.saveRequirementDialog,
        onOpenChange: subscription.setSaveRequirementDialog,
        onAccept: subscription.handleAcceptSaveRequirement,
      })}
      onConfigImport={adapter?.onConfigImport}
      onConfigExport={adapter?.onConfigExport}
    />
  );
}

export function HomeSurface({ adapter }: Props) {
  return (
    <ProductApiAdapterProvider adapter={adapter?.productApi}>
      <ProductInteractionAdapterProvider adapter={adapter?.interactions}>
        <React.Suspense fallback={null}>
          <HomeSurfaceInner adapter={adapter} />
        </React.Suspense>
      </ProductInteractionAdapterProvider>
    </ProductApiAdapterProvider>
  );
}

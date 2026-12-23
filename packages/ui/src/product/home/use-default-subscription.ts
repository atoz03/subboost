"use client";

import * as React from "react";
import { toast } from "@subboost/ui/components/ui/toaster";
import { isCleanNewSubscriptionIntent } from "@subboost/ui/product/subscription/home-url-intent";
import { useUIStore } from "@subboost/ui/store/ui-store";
import type { User } from "@subboost/ui/store/user-store";
import { isDraftUnchanged, markDraftSaved } from "./unsaved-prompt";

export type HomeSubscriptionListItem = {
  id: string;
  isPrimary?: boolean;
  updatedAt?: string;
};

type Options = {
  authChecked: boolean;
  user: Pick<User, "id" | "subscriptionCount"> | null;
  searchParams: Pick<URLSearchParams, "get">;
  /** Without it the home page keeps starting with the current draft. */
  listSubscriptions?: () => Promise<HomeSubscriptionListItem[]>;
};

/** The primary subscription, otherwise the one updated last. */
export function pickDefaultSubscriptionId(subscriptions: HomeSubscriptionListItem[]): string | null {
  const updatedAt = (item: HomeSubscriptionListItem) => Date.parse(item.updatedAt ?? "") || 0;
  let latest: HomeSubscriptionListItem | null = null;
  for (const item of subscriptions) {
    if (item.isPrimary) return item.id;
    if (!latest || updatedAt(item) > updatedAt(latest)) latest = item;
  }
  return latest?.id ?? null;
}

/**
 * Finds the subscription to open on a plain home URL. Unsaved work in the editor always wins: then no
 * subscription is returned, and the editor keeps the subscription the work belongs to.
 */
export function useDefaultSubscription({ authChecked, user, searchParams, listSubscriptions }: Options) {
  const [defaultSubscriptionId, setDefaultSubscriptionId] = React.useState<string | null>(null);
  const [isFindingDefault, setIsFindingDefault] = React.useState(false);

  const isPlainHome = !searchParams.get("editSubscriptionId") && !isCleanNewSubscriptionIntent(searchParams);
  const canOpenDefault = Boolean(listSubscriptions) && isPlainHome;
  const hasSubscriptions = Boolean(user && user.subscriptionCount > 0);
  const enabled = canOpenDefault && authChecked && hasSubscriptions;
  const userId = user?.id ?? null;

  React.useEffect(() => {
    if (!enabled || !listSubscriptions) return;

    let cancelled = false;
    // From here on, whatever changes while the default is loading is the user's work.
    if (isDraftUnchanged()) markDraftSaved();

    const run = async () => {
      setIsFindingDefault(true);
      try {
        const subscriptions = await listSubscriptions();
        if (cancelled) return;

        const { editingSubscription, setEditingSubscription } = useUIStore.getState();
        if (editingSubscription && !subscriptions.some((item) => item.id === editingSubscription.id)) {
          // Deleted in the meantime, so saving has to create a new subscription.
          setEditingSubscription(null);
        }
        if (isDraftUnchanged()) setDefaultSubscriptionId(pickDefaultSubscriptionId(subscriptions));
      } catch (error) {
        if (cancelled) return;
        console.error("Find default subscription error:", error);
        toast({ title: error instanceof Error ? error.message : "加载订阅失败", variant: "destructive" });
      } finally {
        if (!cancelled) setIsFindingDefault(false);
      }
    };
    void run();

    return () => {
      cancelled = true;
      setDefaultSubscriptionId(null);
      setIsFindingDefault(false);
    };
  }, [enabled, listSubscriptions, userId]);

  return {
    defaultSubscriptionId: enabled ? defaultSubscriptionId : null,
    isFindingDefault: enabled && isFindingDefault,
    /** Whether an editing record left by another visit stays valid on this URL. */
    keepsEditingRecord: canOpenDefault && (!authChecked || hasSubscriptions),
  };
}

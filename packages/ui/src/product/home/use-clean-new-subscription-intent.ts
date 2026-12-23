"use client";

import * as React from "react";
import { isCleanNewSubscriptionIntent } from "@subboost/ui/product/subscription/home-url-intent";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { markDraftSaved } from "./unsaved-prompt";

type Options = {
  authChecked: boolean;
  searchParams: Pick<URLSearchParams, "get">;
  setEditingSubscription: (subscription: null) => void;
  setSubscriptionName: (name: string) => void;
  setSubscriptionUrl: (url: string) => void;
  setCopied: (copied: boolean) => void;
};

export function useCleanNewSubscriptionIntent({
  authChecked,
  searchParams,
  setEditingSubscription,
  setSubscriptionName,
  setSubscriptionUrl,
  setCopied,
}: Options) {
  const shouldStartCleanNewSubscription = isCleanNewSubscriptionIntent(searchParams);
  const handledNewSubscriptionIntentRef = React.useRef(false);

  React.useEffect(() => {
    if (!shouldStartCleanNewSubscription) {
      handledNewSubscriptionIntentRef.current = false;
      return;
    }
    if (!authChecked || handledNewSubscriptionIntentRef.current) return;

    handledNewSubscriptionIntentRef.current = true;
    useConfigStore.getState().reset();
    useConfigStore.getState().generateConfig();
    markDraftSaved();
    setEditingSubscription(null);
    setSubscriptionName("");
    setSubscriptionUrl("");
    setCopied(false);
  }, [
    authChecked,
    setCopied,
    setEditingSubscription,
    setSubscriptionName,
    setSubscriptionUrl,
    shouldStartCleanNewSubscription,
  ]);
}

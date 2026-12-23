import type { SubscriptionSource } from "@subboost/ui/store/config-store";

export type EditingSubscription = {
  id: string;
  token: string;
  name: string;
  autoUpdateInterval: number | null;
  smartNodeMatchingEnabled: boolean;
};

export type EditingSubscriptionLoaderOptions = {
  editSubscriptionId: string | null;
  hasEditingSubscription?: boolean;
  userId?: string | null;
  authChecked?: boolean;
  loadSubscription?: (id: string) => Promise<Response>;
  /**
   * Makes the load optional. Asked right before the loaded subscription replaces the editor; false, or a
   * failed load, keeps the editor as it is.
   */
  canReplaceDraft?: () => boolean;
  loginHref?: string;
  setCopied: (copied: boolean) => void;
  setEditingSubscription: (subscription: EditingSubscription | null) => void;
  setStoreSources: (sources: SubscriptionSource[]) => void;
  setSubscriptionName: (name: string) => void;
  setSubscriptionUrl: (url: string) => void;
};

"use client";

import type { HomeSurfaceAdapter } from "@subboost/ui/product/home/home-surface";
import type { HomeSubscriptionListItem } from "@subboost/ui/product/home/use-default-subscription";
import { readJsonResponse, readSourceImportResponse } from "@subboost/ui/product/client-response";
import { createRulesProductApi } from "@subboost/ui/product/api-adapter";
import { LOCAL_AUTO_UPDATE_POLICY } from "@local/lib/auto-update-policy";
import { withCsrfHeaders } from "@subboost/ui/lib/csrf";

const csrfAwareFetch: typeof fetch = (input, init) => {
  const method = init?.method?.toUpperCase() ?? "GET";
  if (method === "GET" || method === "HEAD") return globalThis.fetch(input, init);
  return globalThis.fetch(input, { ...init, headers: withCsrfHeaders(init?.headers) });
};

export const localHomeAdapter: HomeSurfaceAdapter = {
  loginHref: "/login",
  productApi: {
    sourceImport: {
      importSource: async (request) => {
        const data = await readSourceImportResponse(
          await fetch("/api/source-import", {
            method: "POST",
            headers: withCsrfHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(request),
          })
        );
        return {
          content: typeof data.content === "string" ? data.content : "",
          headers: data.headers || {},
          parseResult: data.parseResult,
        };
      },
    },
    templates: {
      catalogEnabled: false,
      builtinEngagementEnabled: false,
    },
    rules: createRulesProductApi({ fetchImpl: csrfAwareFetch }),
  },
  loadSubscription: (id) => fetch(`/api/subscriptions/${encodeURIComponent(id)}`, { cache: "no-store" }),
  listSubscriptions: async () => {
    const response = await fetch("/api/subscriptions", { cache: "no-store" });
    const data = await readJsonResponse<{ subscriptions?: HomeSubscriptionListItem[] }>(response, "加载订阅失败");
    return data.subscriptions ?? [];
  },
  subscription: {
    loginHref: "/login",
    autoUpdateIntervalPolicy: LOCAL_AUTO_UPDATE_POLICY,
    saveSubscription: ({ isEditing, subscriptionId, payload }) => {
      const endpoint =
        isEditing && subscriptionId
          ? `/api/subscriptions/${encodeURIComponent(subscriptionId)}`
          : "/api/subscriptions";
      return fetch(endpoint, {
        method: isEditing ? "PUT" : "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });
    },
  },
};

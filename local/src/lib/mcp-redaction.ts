import { dump, load } from "js-yaml";

const STRIPPED_CONFIG_KEYS = new Set([
  "token",
  "subscriptionUrl",
  "yamlUrl",
  "subscriptionInfo",
  "urls",
  "sources",
  "nodes",
]);

const STRIPPED_PROVIDER_KEYS = new Set(["url", "header", "headers"]);

export type RedactedNodeSummary = {
  name: string;
  type: string;
};

export type RedactedSubscriptionSummary = {
  id: string;
  name: string;
  isPrimary: boolean;
  nodeCount: number;
  sourceCount: number;
  autoUpdateInterval: number | null;
  updatedAt: string | null;
  lastUpdatedAt: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toIsoString(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return null;
}

function redactProxyProviders(value: unknown): unknown {
  if (!isRecord(value)) return "[REDACTED]";
  const result: Record<string, unknown> = {};
  for (const [name, provider] of Object.entries(value)) {
    if (!isRecord(provider)) {
      result[name] = "[REDACTED]";
      continue;
    }
    const redactedProvider: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(provider)) {
      if (STRIPPED_PROVIDER_KEYS.has(key)) continue;
      redactedProvider[key] = redactConfigValue(child);
    }
    result[name] = redactedProvider;
  }
  return result;
}

function redactConfigValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactConfigValue(item));
  if (!isRecord(value)) return value;

  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (STRIPPED_CONFIG_KEYS.has(key)) continue;
    if (key === "proxyProviders" || key === "proxy-providers") {
      result[key] = redactProxyProviders(child);
      continue;
    }
    result[key] = redactConfigValue(child);
  }
  return result;
}

export function redactSubscriptionConfig(config: Record<string, unknown>): Record<string, unknown> {
  return redactConfigValue(config) as Record<string, unknown>;
}

export function redactNodeCatalog(nodes: unknown): RedactedNodeSummary[] {
  if (!Array.isArray(nodes)) return [];
  return nodes.map((node) => {
    const record = isRecord(node) ? node : {};
    return {
      name: typeof record.name === "string" ? record.name : "",
      type: typeof record.type === "string" ? record.type : "",
    };
  });
}

export function redactSubscriptionSummary(summary: {
  id: string;
  name: string;
  isPrimary: boolean;
  nodeCount?: number;
  sourceCount?: number;
  autoUpdateInterval?: number | null;
  updatedAt?: Date | string | null;
  lastUpdatedAt?: Date | string | null;
}): RedactedSubscriptionSummary {
  return {
    id: summary.id,
    name: summary.name,
    isPrimary: summary.isPrimary,
    nodeCount: typeof summary.nodeCount === "number" ? summary.nodeCount : 0,
    sourceCount: typeof summary.sourceCount === "number" ? summary.sourceCount : 0,
    autoUpdateInterval: summary.autoUpdateInterval ?? null,
    updatedAt: toIsoString(summary.updatedAt),
    lastUpdatedAt: toIsoString(summary.lastUpdatedAt),
  };
}

export function redactClashConfigObject(
  input: Record<string, unknown>
): Record<string, unknown> {
  const config = structuredClone(input);

  if (Array.isArray(config.proxies)) {
    config.proxies = config.proxies.map((proxy) => {
      const record = isRecord(proxy) ? proxy : {};
      return {
        name: typeof record.name === "string" ? record.name : "",
        type: typeof record.type === "string" ? record.type : "",
        redacted: true,
      };
    });
  }

  for (const providerKey of ["proxy-providers", "proxyProviders"]) {
    const providers = config[providerKey];
    if (!isRecord(providers)) continue;
    const redactedProviders: Record<string, unknown> = {};
    for (const [name, provider] of Object.entries(providers)) {
      if (!isRecord(provider)) {
        redactedProviders[name] = provider;
        continue;
      }
      const redactedProvider = structuredClone(provider);
      redactedProvider.url = "[REDACTED]";
      delete redactedProvider.header;
      delete redactedProvider.headers;
      redactedProviders[name] = redactedProvider;
    }
    config[providerKey] = redactedProviders;
  }

  if (Array.isArray(config.listeners)) {
    config.listeners = config.listeners.map((listener) => {
      if (!isRecord(listener)) return listener;
      const redactedListener = structuredClone(listener);
      delete redactedListener.users;
      return redactedListener;
    });
  }

  return config;
}

export function redactClashYaml(yamlText: string): string {
  const parsed = load(yamlText);
  if (!isRecord(parsed)) {
    return dump(parsed ?? {}, { lineWidth: -1, noRefs: true });
  }
  return dump(redactClashConfigObject(parsed), { lineWidth: -1, noRefs: true });
}

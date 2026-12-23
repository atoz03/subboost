import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { generateClashYaml } from "@subboost/core/generator";
import { buildGenerateOptionsFromConfig, getEffectiveTestOptions } from "@subboost/core/subscription/config-utils";
import { buildProxyProvidersFromConfig } from "@subboost/core/subscription/proxy-providers";
import { RuleIndexUnavailableError } from "@subboost/server-core/rules";
import { normalizeSubscriptionConfigForPersistence } from "@subboost/server-core/subscription";
import { encryptJson } from "./crypto";
import {
  redactClashYaml,
  redactNodeCatalog,
  redactSubscriptionConfig,
  redactSubscriptionSummary,
  type RedactedNodeSummary,
  type RedactedSubscriptionSummary,
} from "./mcp-redaction";
import { prisma } from "./prisma";
import { searchRules } from "./rule-catalog";
import {
  assertNodeNameFilterKeepsOutput,
  getSubscription,
  listSubscriptions,
  readSubscriptionSecrets,
} from "./subscription-service";

export const MCP_PATCHABLE_CONFIG_KEYS = [
  "template",
  "enabledProxyGroups",
  "hiddenProxyGroups",
  "customProxyGroups",
  "proxyGroupAdvanced",
  "proxyGroupAdvancedModeEnabled",
  "customRuleSets",
  "builtinRuleEdits",
  "customRules",
  "ruleOrder",
  "dialerProxyGroups",
  "proxyGroupNameOverrides",
  "proxyGroupOrder",
  "listenerPorts",
  "groupListeners",
  "nodeNameFilter",
  "dnsYaml",
  "mixedPort",
  "allowLan",
  "testUrl",
  "testInterval",
  "sharedHealthChecks",
  "ruleProviderBaseUrl",
  "cnIpNoResolve",
  "experimentalCnUseCnRuleSet",
  "smartNodeMatchingEnabled",
] as const;

const PATCHABLE_KEY_SET = new Set<string>(MCP_PATCHABLE_CONFIG_KEYS);

export class McpToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpToolError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export type McpSubscriptionConfigResult = {
  subscriptionId: string;
  id: string;
  name: string;
  isPrimary: boolean;
  autoUpdateInterval: number | null;
  updatedAt: string | null;
  lastUpdatedAt: string | null;
  config: Record<string, unknown>;
  nodes: RedactedNodeSummary[];
};

export type McpPatchSubscriptionConfigInput = {
  subscriptionId: string;
  patch: Record<string, unknown>;
  dryRun?: boolean;
};

export type McpPatchSubscriptionConfigResult = {
  subscriptionId: string;
  dryRun: boolean;
  changedKeys: string[];
  config: Record<string, unknown>;
  previewYaml?: string;
};

export type McpPreviewSubscriptionYamlResult = {
  subscriptionId: string;
  name: string;
  yaml: string;
};

export type McpSearchRulesResult = {
  query: string;
  limit: number;
  items: unknown[];
  totalMatched: number;
  totalRules: number;
  source: string;
  error?: string;
};

export async function listMcpSubscriptions(ownerId: string): Promise<{
  subscriptions: RedactedSubscriptionSummary[];
}> {
  const subscriptions = await listSubscriptions(ownerId);
  return { subscriptions: subscriptions.map(redactSubscriptionSummary) };
}

export async function getMcpSubscriptionConfig(
  ownerId: string,
  subscriptionId: string
): Promise<McpSubscriptionConfigResult> {
  const detail = await getSubscription(ownerId, subscriptionId);
  if (!detail) throw new McpToolError("Subscription not found.");
  return {
    subscriptionId: detail.id,
    id: detail.id,
    name: detail.name,
    isPrimary: detail.isPrimary,
    autoUpdateInterval: detail.autoUpdateInterval,
    updatedAt: detail.updatedAt,
    lastUpdatedAt: detail.lastUpdatedAt,
    config: redactSubscriptionConfig(detail.config),
    nodes: redactNodeCatalog(detail.nodes),
  };
}

export async function patchMcpSubscriptionConfig(
  ownerId: string,
  input: McpPatchSubscriptionConfigInput
): Promise<McpPatchSubscriptionConfigResult> {
  const row = await prisma.subscription.findFirst({
    where: { id: input.subscriptionId, ownerId },
  });
  if (!row) throw new McpToolError("Subscription not found.");

  if (!isRecord(input.patch)) {
    throw new McpToolError("Patch must be an object.");
  }
  const patch = input.patch;
  const patchKeys = Object.keys(patch);
  const rejectedKeys = patchKeys.filter((key) => !PATCHABLE_KEY_SET.has(key));
  if (rejectedKeys.length > 0) {
    throw new McpToolError(`Patch rejected: keys not allowed: ${rejectedKeys.join(", ")}`);
  }
  if (
    Object.prototype.hasOwnProperty.call(patch, "smartNodeMatchingEnabled") &&
    typeof patch.smartNodeMatchingEnabled !== "boolean"
  ) {
    throw new McpToolError("smartNodeMatchingEnabled must be a boolean.");
  }

  const secrets = readSubscriptionSecrets(row);
  const existingConfig = secrets.config;
  const hasExistingSources = Object.prototype.hasOwnProperty.call(existingConfig, "sources");
  const existingSources = existingConfig.sources;

  const mergedConfig: Record<string, unknown> = { ...existingConfig };
  for (const key of MCP_PATCHABLE_CONFIG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const value = patch[key];
    if (value === undefined) {
      delete mergedConfig[key];
    } else {
      mergedConfig[key] = value;
    }
  }

  const normalized = normalizeSubscriptionConfigForPersistence(
    {
      config: mergedConfig,
      ...(Object.prototype.hasOwnProperty.call(patch, "smartNodeMatchingEnabled")
        ? { smartNodeMatchingEnabled: patch.smartNodeMatchingEnabled }
        : {}),
    },
    {
      existingConfig,
      mergeExistingConfig: true,
      defaultSmartNodeMatchingEnabled: true,
      idFactory: randomUUID,
      splitUrlLines: true,
    }
  );

  if (hasExistingSources) {
    normalized.sources = existingSources;
  } else {
    delete normalized.sources;
  }

  let generatedYaml: string;
  try {
    assertNodeNameFilterKeepsOutput(secrets.nodes, normalized);
    const { testUrl, testInterval } = getEffectiveTestOptions(normalized);
    const proxyProviders = buildProxyProvidersFromConfig(normalized, { testUrl, testInterval });
    generatedYaml = generateClashYamlSafe(normalized, secrets.nodes, proxyProviders);
  } catch (error) {
    if (error instanceof McpToolError) throw error;
    throw new McpToolError(error instanceof Error ? error.message : "Configuration validation failed.");
  }

  const changedKeys = Array.from(new Set(
    patchKeys.filter(
      (key) => PATCHABLE_KEY_SET.has(key) && !isDeepStrictEqual(existingConfig[key], normalized[key])
    )
  )).sort();

  const redactedConfig = redactSubscriptionConfig(normalized);

  if (input.dryRun === true) {
    return {
      subscriptionId: row.id,
      dryRun: true,
      changedKeys,
      config: redactedConfig,
      previewYaml: redactClashYaml(generatedYaml),
    };
  }

  await prisma.subscription.update({
    where: { id: row.id },
    data: { encryptedConfig: encryptJson(normalized) },
  });

  return {
    subscriptionId: row.id,
    dryRun: false,
    changedKeys,
    config: redactedConfig,
  };
}

function generateClashYamlSafe(
  config: Record<string, unknown>,
  nodes: Parameters<typeof buildGenerateOptionsFromConfig>[1]["nodes"],
  proxyProviders: Record<string, unknown> | undefined
): string {
  const options = buildGenerateOptionsFromConfig(config, {
    nodes,
    ...(proxyProviders ? { proxyProviders } : {}),
  });
  return generateClashYaml(options);
}

export async function previewMcpSubscriptionYaml(
  ownerId: string,
  subscriptionId: string
): Promise<McpPreviewSubscriptionYamlResult> {
  const row = await prisma.subscription.findFirst({
    where: { id: subscriptionId, ownerId },
  });
  if (!row) throw new McpToolError("Subscription not found.");

  try {
    const secrets = readSubscriptionSecrets(row);
    const { testUrl, testInterval } = getEffectiveTestOptions(secrets.config);
    const proxyProviders = buildProxyProvidersFromConfig(secrets.config, { testUrl, testInterval });
    const yaml = generateClashYamlSafe(secrets.config, secrets.nodes, proxyProviders);
    return {
      subscriptionId: row.id,
      name: row.name,
      yaml: redactClashYaml(yaml),
    };
  } catch (error) {
    if (error instanceof McpToolError) throw error;
    throw new McpToolError(error instanceof Error ? error.message : "Unable to generate YAML preview.");
  }
}

export async function searchMcpRules(input: {
  query: string;
  limit?: number;
}): Promise<McpSearchRulesResult> {
  const limit =
    typeof input.limit === "number" && Number.isFinite(input.limit)
      ? Math.min(50, Math.max(1, Math.trunc(input.limit)))
      : 20;

  try {
    const result = await searchRules({
      keyword: input.query,
      type: "all",
      page: 1,
      size: limit,
      allowStale: true,
    });
    return {
      query: input.query,
      limit,
      items: result.items,
      totalMatched: result.totalMatched,
      totalRules: result.totalRules,
      source: result.source,
    };
  } catch (error) {
    if (error instanceof RuleIndexUnavailableError) {
      return {
        query: input.query,
        limit,
        items: [],
        totalMatched: 0,
        totalRules: 0,
        source: "unavailable",
        error: "规则库暂不可用，请稍后重试",
      };
    }
    throw error;
  }
}

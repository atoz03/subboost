import { loadMihomoYaml } from "@subboost/core/config/yaml-schema";
import { buildPolicyTargetContext } from "@subboost/core/generator/policy-targets";
import { isSubscriptionInfoNodeName } from "@subboost/core/subscription/info-node-name";
import type { ProxyGroup } from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";

type PolicyTargetContext = ReturnType<typeof buildPolicyTargetContext>;
type GeneratedConfigPreview = {
  nodes: ParsedNode[];
  proxyGroups: ProxyGroup[];
  policyContext: PolicyTargetContext;
};

function namedEntries<T extends { name: string }>(items: unknown[]): T[] {
  return items.filter((item): item is T =>
    item !== null && typeof item === "object" && "name" in item && typeof item.name === "string"
  );
}

function parseGeneratedConfig(yaml: string): GeneratedConfigPreview | undefined {
  try {
    const config = loadMihomoYaml(yaml) as Record<string, unknown> | null;
    if (!config) return undefined;
    const groups = config["proxy-groups"];
    const proxies = config.proxies;
    if ((!Array.isArray(groups) && groups !== null) || (!Array.isArray(proxies) && proxies !== null)) return undefined;
    const proxyGroups = namedEntries<ProxyGroup>(groups ?? []);
    const nodes = namedEntries<ParsedNode>(proxies ?? []);
    const policyContext = buildPolicyTargetContext(
      proxyGroups.map((group) => group.name),
      nodes.map((node) => node.name).filter((name) => !isSubscriptionInfoNodeName(name)),
    );
    return { nodes, proxyGroups, policyContext };
  } catch {
    return undefined;
  }
}

/** Targets are unique and only ever looked up by name, so a different order is still the same context. */
function isSamePolicyContext(left: PolicyTargetContext, right: PolicyTargetContext): boolean {
  if (left.fallbackPolicyTarget !== right.fallbackPolicyTarget ||
    left.availablePolicyTargets.length !== right.availablePolicyTargets.length) return false;
  const targets = new Set(left.availablePolicyTargets);
  return right.availablePolicyTargets.every((target) => targets.has(target));
}

let lastParse: { yaml: string; preview: GeneratedConfigPreview | undefined } | undefined;
let lastPolicyContext: PolicyTargetContext | undefined;

/**
 * Parsing a large configuration takes several milliseconds and every editor panel needs the result, so the
 * last one is kept and shared. Callers must not modify it.
 */
export function getGeneratedConfigPreview(yaml: string | undefined): GeneratedConfigPreview | undefined {
  if (!yaml?.trim()) return undefined;
  if (lastParse?.yaml !== yaml) {
    const preview = parseGeneratedConfig(yaml);
    if (preview) {
      // Most edits leave the target names alone. Keeping the same object then spares the panels a re-render.
      if (lastPolicyContext && isSamePolicyContext(lastPolicyContext, preview.policyContext)) {
        preview.policyContext = lastPolicyContext;
      }
      lastPolicyContext = preview.policyContext;
    }
    lastParse = { yaml, preview };
  }
  return lastParse.preview;
}

/** Read the exact targets and fallback of the configuration currently shown to the user. */
export function getGeneratedPolicyTargetContext(yaml: string | undefined) {
  return getGeneratedConfigPreview(yaml)?.policyContext;
}

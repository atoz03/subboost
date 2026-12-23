import { beforeEach, describe, expect, it, vi } from "vitest";
import { RuleIndexUnavailableError } from "@subboost/server-core/rules";
import { encryptJson } from "./crypto";

const mockFindFirst = vi.fn();
const mockUpdate = vi.fn();
const mockGetSubscription = vi.fn();
const mockListSubscriptions = vi.fn();
const mockSearchRules = vi.fn();

vi.mock("./prisma", () => ({
  prisma: {
    subscription: {
      findFirst: (...args: unknown[]) => mockFindFirst(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
    },
  },
}));

vi.mock("./subscription-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./subscription-service")>();
  return {
    ...actual,
    getSubscription: (...args: unknown[]) => mockGetSubscription(...args),
    listSubscriptions: (...args: unknown[]) => mockListSubscriptions(...args),
  };
});

vi.mock("./rule-catalog", () => ({
  searchRules: (...args: unknown[]) => mockSearchRules(...args),
}));

import {
  getMcpSubscriptionConfig,
  McpToolError,
  patchMcpSubscriptionConfig,
  previewMcpSubscriptionYaml,
  searchMcpRules,
} from "./mcp-service";

function makeSubscriptionRow(config: Record<string, unknown> = {}) {
  return {
    id: "sub-1",
    ownerId: "owner-1",
    name: "Main",
    token: "secret-token",
    isPrimary: true,
    encryptedUrls: encryptJson(["https://provider.example/sub?token=secret"]),
    encryptedNodes: encryptJson([
      { name: "HK 01", type: "ss", server: "hk.secret.example", port: 443, cipher: "aes-128-gcm", password: "pw" },
    ]),
    encryptedConfig: encryptJson(config),
    encryptedSubscriptionInfo: encryptJson({}),
    autoUpdateInterval: 3600,
    cacheExpiresAt: null,
    lastAccessedAt: null,
    lastUpdatedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

describe("MCP service edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENCRYPTION_KEY = "test-encryption-key-for-mcp-service-01";
  });

  it("throws McpToolError when subscription is missing for get/patch/preview", async () => {
    mockGetSubscription.mockResolvedValue(null);
    mockFindFirst.mockResolvedValue(null);

    await expect(getMcpSubscriptionConfig("owner-1", "missing")).rejects.toThrow(McpToolError);
    await expect(
      patchMcpSubscriptionConfig("owner-1", { subscriptionId: "missing", patch: { mixedPort: 7890 } })
    ).rejects.toThrow(McpToolError);
    await expect(previewMcpSubscriptionYaml("owner-1", "missing")).rejects.toThrow(McpToolError);
  });

  it("validates patch shape, disallowed keys, and smartNodeMatchingEnabled type", async () => {
    mockFindFirst.mockResolvedValue(makeSubscriptionRow({ mixedPort: 7890 }));

    await expect(
      patchMcpSubscriptionConfig("owner-1", {
        subscriptionId: "sub-1",
        patch: null as unknown as Record<string, unknown>,
      })
    ).rejects.toThrow("Patch must be an object.");

    await expect(
      patchMcpSubscriptionConfig("owner-1", {
        subscriptionId: "sub-1",
        patch: { sources: [], token: "x" },
      })
    ).rejects.toThrow("Patch rejected: keys not allowed: sources, token");

    await expect(
      patchMcpSubscriptionConfig("owner-1", {
        subscriptionId: "sub-1",
        patch: { smartNodeMatchingEnabled: "yes" },
      })
    ).rejects.toThrow("smartNodeMatchingEnabled must be a boolean.");
  });

  it("handles undefined deletion, smartNodeMatchingEnabled, dryRun without sources, and validation failure", async () => {
    mockFindFirst.mockResolvedValue(
      makeSubscriptionRow({ mixedPort: 7890, allowLan: true })
    );

    const dryResult = await patchMcpSubscriptionConfig("owner-1", {
      subscriptionId: "sub-1",
      patch: { allowLan: undefined, smartNodeMatchingEnabled: false },
      dryRun: true,
    });
    expect(dryResult.dryRun).toBe(true);
    expect(dryResult.previewYaml).toBeDefined();
    expect(dryResult.config).not.toHaveProperty("sources");
    expect(mockUpdate).not.toHaveBeenCalled();

    // Filter out all nodes to trigger assertNodeNameFilterKeepsOutput failure
    await expect(
      patchMcpSubscriptionConfig("owner-1", {
        subscriptionId: "sub-1",
        patch: {
          nodeNameFilter: {
            enabled: true,
            excludeRegexes: ["HK"],
          },
        },
      })
    ).rejects.toThrow(McpToolError);
  });

  it("handles searchMcpRules limit clamping, RuleIndexUnavailableError, and unexpected errors", async () => {
    mockSearchRules.mockResolvedValueOnce({
      items: [],
      totalMatched: 0,
      totalRules: 10,
      source: "cache",
    });
    const clamped = await searchMcpRules({ query: "openai", limit: 999 });
    expect(clamped.limit).toBe(50);

    mockSearchRules.mockRejectedValueOnce(new RuleIndexUnavailableError("down"));
    const unavailable = await searchMcpRules({ query: "openai" });
    expect(unavailable.source).toBe("unavailable");
    expect(unavailable.limit).toBe(20);
    expect(unavailable.error).toBeDefined();

    mockSearchRules.mockRejectedValueOnce(new Error("boom"));
    await expect(searchMcpRules({ query: "openai" })).rejects.toThrow("boom");
  });
});

import { load } from "js-yaml";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  localAdminFindUnique: vi.fn(),
  localAdminFindFirst: vi.fn(),
  subscriptionFindFirst: vi.fn(),
  subscriptionUpdate: vi.fn(),
  listSubscriptions: vi.fn(),
  getSubscription: vi.fn(),
  readSubscriptionSecrets: vi.fn(),
  assertNodeNameFilterKeepsOutput: vi.fn(),
  searchRules: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@local/lib/prisma", () => ({
  prisma: {
    localAdmin: {
      findUnique: mocks.localAdminFindUnique,
      findFirst: mocks.localAdminFindFirst,
    },
    subscription: {
      findFirst: mocks.subscriptionFindFirst,
      update: mocks.subscriptionUpdate,
    },
  },
}));

vi.mock("@local/lib/crypto", () => ({
  encryptJson: (value: unknown) => JSON.stringify(value),
  decryptJson: vi.fn(),
  decryptJsonObject: vi.fn(),
}));

vi.mock("@local/lib/subscription-service", () => ({
  listSubscriptions: mocks.listSubscriptions,
  getSubscription: mocks.getSubscription,
  readSubscriptionSecrets: mocks.readSubscriptionSecrets,
  assertNodeNameFilterKeepsOutput: mocks.assertNodeNameFilterKeepsOutput,
}));

vi.mock("@local/lib/rule-catalog", () => ({
  searchRules: mocks.searchRules,
}));

import { DELETE, GET, POST } from "./route";

const originalEnv = {
  MCP_API_TOKEN: process.env.MCP_API_TOKEN,
  MCP_API_TOKENS: process.env.MCP_API_TOKENS,
  MCP_OWNER_USERNAME: process.env.MCP_OWNER_USERNAME,
};

const subscriptionRow = {
  id: "sub-1",
  ownerId: "admin-1",
  name: "Main",
  token: "subscription-token-secret",
  isPrimary: true,
  encryptedUrls: "[]",
  encryptedNodes: "[]",
  encryptedConfig: "{}",
  encryptedSubscriptionInfo: null,
  autoUpdateInterval: 3600,
  cacheExpiresAt: null,
  lastAccessedAt: null,
  lastUpdatedAt: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const secrets = {
  urls: ["https://hidden-source.example/sub?token=source-secret"],
  nodes: [
    {
      name: "Node 1",
      type: "trojan",
      server: "node-secret.example.com",
      port: 443,
      password: "node-password-secret",
      sni: "sni-secret",
    },
  ],
  config: {
    template: "standard",
    mixedPort: 7897,
    enabledProxyGroups: ["select", "final"],
    sources: [
      {
        id: "source-1",
        type: "url",
        content: "https://hidden-source.example/sub?token=source-secret",
      },
    ],
  },
  subscriptionInfo: {},
};

function mcpPost(
  body: unknown,
  options: { token?: string | null } = {}
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (options.token !== null) {
    headers.authorization = `Bearer ${options.token ?? "test-token"}`;
  }
  return POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    })
  );
}

async function rpc(body: unknown, options: { token?: string | null } = {}) {
  const response = await mcpPost(body, options);
  expect(response.status).toBe(200);
  return response.json() as Promise<{
    jsonrpc: string;
    id: number;
    result?: Record<string, unknown>;
    error?: Record<string, unknown>;
  }>;
}

async function callTool(name: string, args: Record<string, unknown>) {
  const json = await rpc({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return json.result as {
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
}

describe("MCP Streamable HTTP route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MCP_API_TOKEN = "test-token";
    delete process.env.MCP_API_TOKENS;
    delete process.env.MCP_OWNER_USERNAME;

    mocks.localAdminFindFirst.mockResolvedValue({ id: "admin-1", username: "alice" });
    mocks.localAdminFindUnique.mockResolvedValue({ id: "admin-bob", username: "bob" });
    mocks.subscriptionFindFirst.mockResolvedValue(subscriptionRow);
    mocks.subscriptionUpdate.mockResolvedValue(subscriptionRow);
    mocks.readSubscriptionSecrets.mockReturnValue(secrets);
    mocks.listSubscriptions.mockResolvedValue([
      {
        id: "sub-1",
        name: "Main",
        token: "subscription-token-secret",
        subscriptionUrl: "https://local.test/api/subscriptions/secret/config.yaml",
        yamlUrl: "https://local.test/api/subscriptions/secret/config.yaml",
        nodeCount: 1,
        sourceCount: 1,
        isPrimary: true,
        autoUpdateInterval: 3600,
        smartNodeMatchingEnabled: true,
        cacheExpiresAt: null,
        lastAccessedAt: null,
        lastUpdatedAt: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        autoUpdateState: {
          externalFailureCount: 0,
          lastFailedAt: null,
          lastAttemptedAt: null,
          nodeQuotaFailureCount: 0,
          lastNodeQuotaExceededAt: null,
          nodeQuotaActual: null,
          nodeQuotaLimit: null,
          disabledAt: null,
          disabledReason: null,
          disabledPreviousInterval: null,
        },
      },
    ]);
    mocks.searchRules.mockResolvedValue({
      items: [
        {
          id: "geosite:cn",
          name: "cn",
          nameZh: "国内",
          category: "cn",
          behavior: "domain",
          format: "mrs",
          url: "https://rules.example/geosite/cn.mrs",
        },
      ],
      keyword: "cn",
      type: "all",
      page: 1,
      size: 20,
      totalMatched: 1,
      totalRules: 100,
      source: "remote",
    });
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("returns 503 when no MCP token is configured", async () => {
    delete process.env.MCP_API_TOKEN;
    delete process.env.MCP_API_TOKENS;

    const response = await mcpPost({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: "MCP endpoint is disabled" });
  });

  it("requires a valid bearer token before handling MCP requests", async () => {
    const missing = await mcpPost(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { token: null }
    );
    expect(missing.status).toBe(401);

    const invalid = await mcpPost(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { token: "wrong-token" }
    );
    expect(invalid.status).toBe(401);

    const getMissing = await GET(new Request("http://localhost/api/mcp"));
    expect(getMissing.status).toBe(401);

    const getValid = await GET(
      new Request("http://localhost/api/mcp", {
        headers: { authorization: "Bearer test-token" },
      })
    );
    expect(getValid.status).toBe(405);
    expect(getValid.headers.get("allow")).toBe("POST");

    const deleteValid = await DELETE(
      new Request("http://localhost/api/mcp", {
        method: "DELETE",
        headers: { authorization: "Bearer test-token" },
      })
    );
    expect(deleteValid.status).toBe(405);
  });

  it("authenticates multi-user tokens against LocalAdmin.username", async () => {
    delete process.env.MCP_API_TOKEN;
    process.env.MCP_API_TOKENS = "bob:bob-token";

    const response = await mcpPost(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { token: "bob-token" }
    );

    expect(response.status).toBe(200);
    expect(mocks.localAdminFindUnique).toHaveBeenCalledWith({
      where: { username: "bob" },
      select: { id: true, username: true },
    });
  });

  it("handles initialize and lists all five tools", async () => {
    const init = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      },
    });
    expect(init.result).toMatchObject({
      serverInfo: { name: "subboost" },
    });

    const listed = await rpc({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    const tools = listed.result?.tools as Array<{ name: string }>;
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_subscription_config",
      "list_subscriptions",
      "patch_subscription_config",
      "preview_subscription_yaml",
      "search_rules",
    ]);
  });

  it("calls list_subscriptions with redacted summaries", async () => {
    const result = await callTool("list_subscriptions", {});
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    expect(text).not.toContain("subscription-token-secret");
    expect(text).not.toContain("local.test");
    const data = JSON.parse(text);
    expect(data).toEqual({
      subscriptions: [
        {
          id: "sub-1",
          name: "Main",
          isPrimary: true,
          nodeCount: 1,
          sourceCount: 1,
          autoUpdateInterval: 3600,
          updatedAt: "2026-01-01T00:00:00.000Z",
          lastUpdatedAt: null,
        },
      ],
    });
  });

  it("returns a redacted config and node catalog", async () => {
    mocks.getSubscription.mockResolvedValue({
      ...subscriptionRow,
      urls: secrets.urls,
      nodes: secrets.nodes,
      config: {
        ...secrets.config,
        token: "config-token-secret",
        proxyProviders: {
          url_1: {
            type: "http",
            url: "https://hidden-provider.example/sub",
            header: { Authorization: "Bearer provider-header-secret" },
            path: "./proxy_providers/url_1.yaml",
          },
        },
      },
      subscriptionInfo: { upload: 1 },
    });

    const result = await callTool("get_subscription_config", { subscriptionId: "sub-1" });
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    for (const secret of [
      "config-token-secret",
      "hidden-provider.example",
      "provider-header-secret",
      "hidden-source.example",
      "node-secret.example.com",
      "node-password-secret",
      "sni-secret",
    ]) {
      expect(text).not.toContain(secret);
    }
    const data = JSON.parse(text);
    expect(data.subscriptionId).toBe("sub-1");
    expect(data.config.sources).toBeUndefined();
    expect(data.config.proxyProviders).toEqual({
      url_1: { type: "http", path: "./proxy_providers/url_1.yaml" },
    });
    expect(data.nodes).toEqual([{ name: "Node 1", type: "trojan" }]);
  });

  it("validates and dry-runs a whitelisted patch without writing", async () => {
    const result = await callTool("patch_subscription_config", {
      subscriptionId: "sub-1",
      patch: { mixedPort: 7899 },
      dryRun: true,
    });

    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    expect(text).not.toContain("node-secret.example.com");
    expect(text).not.toContain("source-secret");
    const data = JSON.parse(text);
    expect(data).toMatchObject({
      subscriptionId: "sub-1",
      dryRun: true,
      changedKeys: ["mixedPort"],
    });
    expect(data.config.mixedPort).toBe(7899);
    expect(data.config.sources).toBeUndefined();
    expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();

    const parsedYaml = load(data.previewYaml) as Record<string, unknown>;
    expect(parsedYaml["mixed-port"]).toBe(7899);
    expect(parsedYaml.proxies).toEqual([
      { name: "Node 1", type: "trojan", redacted: true },
    ]);
  });

  it("rejects unknown or sensitive patch keys", async () => {
    for (const patch of [
      { sources: [] },
      { urls: ["https://hidden.example"] },
      { nodes: [] },
      { token: "secret" },
      { proxyProviders: {} },
      { unknownKey: true },
    ]) {
      const result = await callTool("patch_subscription_config", {
        subscriptionId: "sub-1",
        patch,
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("keys not allowed");
    }
    expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
  });

  it("persists a whitelisted patch while preserving urls, nodes and sources", async () => {
    const result = await callTool("patch_subscription_config", {
      subscriptionId: "sub-1",
      patch: { mixedPort: 7900, smartNodeMatchingEnabled: false },
      dryRun: false,
    });

    expect(result.isError).toBeUndefined();
    expect(mocks.subscriptionUpdate).toHaveBeenCalledTimes(1);
    const updateCall = mocks.subscriptionUpdate.mock.calls[0][0] as {
      where: { id: string };
      data: { encryptedConfig: string };
    };
    expect(updateCall.where).toEqual({ id: "sub-1" });
    expect(Object.keys(updateCall.data)).toEqual(["encryptedConfig"]);
    const saved = JSON.parse(updateCall.data.encryptedConfig) as Record<string, unknown>;
    expect(saved.mixedPort).toBe(7900);
    expect(saved.smartNodeMatchingEnabled).toBe(false);
    expect(saved.sources).toEqual(secrets.config.sources);
  });

  it("previews redacted generated Clash YAML", async () => {
    const result = await callTool("preview_subscription_yaml", { subscriptionId: "sub-1" });
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text;
    expect(text).not.toContain("node-secret.example.com");
    expect(text).not.toContain("node-password-secret");
    expect(text).not.toContain("sni-secret");
    const data = JSON.parse(text);
    expect(data.subscriptionId).toBe("sub-1");
    const parsedYaml = load(data.yaml) as Record<string, unknown>;
    expect(parsedYaml.proxies).toEqual([
      { name: "Node 1", type: "trojan", redacted: true },
    ]);
    expect(Array.isArray(parsedYaml.rules)).toBe(true);
  });

  it("searches the built-in rule catalog", async () => {
    const result = await callTool("search_rules", { query: "cn", limit: 5 });
    expect(result.isError).toBeUndefined();
    expect(mocks.searchRules).toHaveBeenCalledWith({
      keyword: "cn",
      type: "all",
      page: 1,
      size: 5,
      allowStale: true,
    });
    const data = JSON.parse(result.content[0].text);
    expect(data.items).toHaveLength(1);
    expect(data.totalMatched).toBe(1);
  });
});

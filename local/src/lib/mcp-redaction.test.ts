import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import {
  redactClashConfigObject,
  redactClashYaml,
  redactNodeCatalog,
  redactSubscriptionConfig,
  redactSubscriptionSummary,
} from "./mcp-redaction";

describe("MCP redaction", () => {
  it("strips sensitive config fields and proxy provider urls/headers", () => {
    const redacted = redactSubscriptionConfig({
      template: "standard",
      mixedPort: 7897,
      token: "subscription-token",
      subscriptionUrl: "https://local.test/api/subscriptions/secret/config.yaml",
      yamlUrl: "https://local.test/api/subscriptions/secret/config.yaml",
      subscriptionInfo: { upload: 1 },
      urls: ["https://provider.example/sub?token=secret"],
      sources: [{ id: "s1", type: "url", content: "https://provider.example/sub?token=secret" }],
      proxyProviders: {
        url_1: {
          type: "http",
          url: "https://provider.example/sub?token=secret",
          header: { Authorization: "Bearer provider-secret" },
          headers: { "X-Token": "provider-secret" },
          path: "./proxy_providers/url_1.yaml",
        },
      },
    });

    expect(redacted).toEqual({
      template: "standard",
      mixedPort: 7897,
      proxyProviders: {
        url_1: {
          type: "http",
          path: "./proxy_providers/url_1.yaml",
        },
      },
    });
    expect(JSON.stringify(redacted)).not.toContain("secret");
  });

  it("exposes only node name and type", () => {
    const nodes = redactNodeCatalog([
      {
        name: "US 1",
        type: "vless",
        server: "secret.example.com",
        port: 443,
        password: "password-secret",
        uuid: "uuid-secret",
        "private-key": "private-key-secret",
        "public-key": "public-key-secret",
        "short-id": "short-id-secret",
        sni: "sni-secret",
        servername: "servername-secret",
        "auth-key": "auth-key-secret",
        headers: { Authorization: "Bearer header-secret" },
        "ws-opts": { path: "/ws-secret" },
        "reality-opts": { "public-key": "public-key-secret" },
        "plugin-opts": { password: "plugin-secret" },
      },
    ]);

    expect(nodes).toEqual([{ name: "US 1", type: "vless" }]);
    expect(JSON.stringify(nodes)).not.toContain("secret");
  });

  it("keeps only the summary whitelist fields", () => {
    const summary = redactSubscriptionSummary({
      id: "sub-1",
      name: "Main",
      isPrimary: true,
      nodeCount: 3,
      sourceCount: 2,
      autoUpdateInterval: 3600,
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      lastUpdatedAt: null,
      token: "secret-token",
      subscriptionUrl: "https://local.test/secret",
      yamlUrl: "https://local.test/secret",
    } as Parameters<typeof redactSubscriptionSummary>[0]);

    expect(summary).toEqual({
      id: "sub-1",
      name: "Main",
      isPrimary: true,
      nodeCount: 3,
      sourceCount: 2,
      autoUpdateInterval: 3600,
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastUpdatedAt: null,
    });
  });

  it("redacts generated Clash YAML while keeping safe sections intact", () => {
    const rawYaml = `
mixed-port: 7890
proxies:
  - name: "US 1"
    type: vless
    server: secret.example.com
    port: 443
    uuid: uuid-secret
    reality-opts:
      public-key: public-key-secret
      short-id: short-id-secret
proxy-providers:
  url_1:
    type: http
    url: https://provider.example/sub?token=provider-secret
    path: ./proxy_providers/url_1.yaml
    header:
      Authorization: Bearer provider-token-secret
    health-check:
      enable: true
      url: https://www.gstatic.com/generate_204
proxy-groups:
  - name: PROXY
    type: select
    proxies:
      - "US 1"
rules:
  - MATCH,PROXY
rule-providers:
  ads:
    type: http
    behavior: domain
    url: https://rules.example/ads.mrs
dns:
  enable: true
listeners:
  - name: mixed-in
    type: mixed
    port: 7000
    users:
      - username: listener-user-secret
        password: listener-password-secret
sniffer:
  enable: true
`;

    const redactedYaml = redactClashYaml(rawYaml);
    const parsed = load(redactedYaml) as Record<string, unknown>;

    expect(parsed.proxies).toEqual([{ name: "US 1", type: "vless", redacted: true }]);
    expect(parsed["proxy-providers"]).toEqual({
      url_1: {
        type: "http",
        url: "[REDACTED]",
        path: "./proxy_providers/url_1.yaml",
        "health-check": {
          enable: true,
          url: "https://www.gstatic.com/generate_204",
        },
      },
    });
    expect(parsed["proxy-groups"]).toEqual([
      { name: "PROXY", type: "select", proxies: ["US 1"] },
    ]);
    expect(parsed.rules).toEqual(["MATCH,PROXY"]);
    expect(parsed["rule-providers"]).toEqual({
      ads: {
        type: "http",
        behavior: "domain",
        url: "https://rules.example/ads.mrs",
      },
    });
    expect(parsed.dns).toEqual({ enable: true });
    expect(parsed.sniffer).toEqual({ enable: true });
    expect(parsed.listeners).toEqual([{ name: "mixed-in", type: "mixed", port: 7000 }]);
    expect(parsed["mixed-port"]).toBe(7890);

    for (const secret of [
      "secret.example.com",
      "uuid-secret",
      "public-key-secret",
      "short-id-secret",
      "provider.example",
      "provider-secret",
      "provider-token-secret",
      "listener-user-secret",
      "listener-password-secret",
    ]) {
      expect(redactedYaml).not.toContain(secret);
    }
  });

  it("redacts proxy provider headers and listener users in config objects", () => {
    const redacted = redactClashConfigObject({
      proxies: [{ name: "N", type: "trojan", server: "secret", password: "secret" }],
      "proxy-providers": {
        p: { type: "http", url: "https://secret", header: { a: "secret" }, headers: { b: "secret" }, path: "./p.yaml" },
      },
      listeners: [{ name: "l", type: "mixed", port: 1, users: [{ username: "u", password: "secret" }] }],
    });

    expect(redacted).toEqual({
      proxies: [{ name: "N", type: "trojan", redacted: true }],
      "proxy-providers": { p: { type: "http", url: "[REDACTED]", path: "./p.yaml" } },
      listeners: [{ name: "l", type: "mixed", port: 1 }],
    });
  });

  it("handles non-record, non-array, and scalar edge inputs safely", () => {
    expect(
      redactSubscriptionConfig({
        proxyProviders: "raw-string",
        "proxy-providers": { bad: "not-an-object" },
        nested: [{ token: "secret", ok: 1 }],
      })
    ).toEqual({
      proxyProviders: "[REDACTED]",
      "proxy-providers": { bad: "[REDACTED]" },
      nested: [{ ok: 1 }],
    });

    expect(redactNodeCatalog("not-an-array")).toEqual([]);
    expect(redactNodeCatalog([null, { name: 123, type: 456 }])).toEqual([
      { name: "", type: "" },
      { name: "", type: "" },
    ]);

    expect(
      redactSubscriptionSummary({
        id: "sub-2",
        name: "Sub 2",
        isPrimary: false,
        updatedAt: "2026-01-02T00:00:00.000Z",
        lastUpdatedAt: undefined,
      })
    ).toEqual({
      id: "sub-2",
      name: "Sub 2",
      isPrimary: false,
      nodeCount: 0,
      sourceCount: 0,
      autoUpdateInterval: null,
      updatedAt: "2026-01-02T00:00:00.000Z",
      lastUpdatedAt: null,
    });

    expect(
      redactClashConfigObject({
        proxies: [null, { name: 1, type: 2 }],
        "proxy-providers": { bad: "raw" },
        listeners: ["raw-listener"],
      })
    ).toEqual({
      proxies: [
        { name: "", type: "", redacted: true },
        { name: "", type: "", redacted: true },
      ],
      "proxy-providers": { bad: "raw" },
      listeners: ["raw-listener"],
    });

    expect(redactClashYaml("just-a-scalar").trim()).toBe("just-a-scalar");
    expect(redactClashYaml("null").trim()).toBe("{}");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findFirst: vi.fn(),
}));

vi.mock("./prisma", () => ({
  prisma: {
    localAdmin: {
      findUnique: mocks.findUnique,
      findFirst: mocks.findFirst,
    },
  },
}));

import {
  authenticateMcpRequest,
  extractMcpBearerToken,
  findMatchingMcpToken,
  parseMcpTokenConfig,
} from "./mcp-auth";

describe("MCP bearer token authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("parses multi-user tokens and the single-user token", () => {
    const config = parseMcpTokenConfig({
      MCP_API_TOKENS: "alice:secret1, bob:secret2,broken,:no-user,carol:",
      MCP_API_TOKEN: "single-token",
    });

    expect(config).toEqual({
      enabled: true,
      entries: [
        { username: "alice", token: "secret1" },
        { username: "bob", token: "secret2" },
        { token: "single-token" },
      ],
    });
  });

  it("maps a single-user token to MCP_OWNER_USERNAME", () => {
    const config = parseMcpTokenConfig({
      MCP_API_TOKEN: "single-token",
      MCP_OWNER_USERNAME: "owner",
    });

    expect(config).toEqual({
      enabled: true,
      entries: [{ username: "owner", token: "single-token" }],
    });
  });

  it("is disabled when no token env var is configured", () => {
    expect(parseMcpTokenConfig({})).toEqual({ enabled: false, entries: [] });
  });

  it("matches tokens and rejects wrong tokens", () => {
    const entries = [
      { username: "alice", token: "secret1" },
      { username: "bob", token: "secret2" },
    ];
    expect(findMatchingMcpToken("secret2", entries)).toEqual(entries[1]);
    expect(findMatchingMcpToken("secret3", entries)).toBeNull();
  });

  it("extracts bearer tokens case-insensitively and rejects malformed headers", () => {
    expect(extractMcpBearerToken("Bearer abc")).toBe("abc");
    expect(extractMcpBearerToken("bearer abc")).toBe("abc");
    expect(extractMcpBearerToken("Basic abc")).toBeNull();
    expect(extractMcpBearerToken("Bearer ")).toBeNull();
    expect(extractMcpBearerToken(null)).toBeNull();
  });

  it("returns 503 when the MCP endpoint is disabled", async () => {
    const result = await authenticateMcpRequest(
      new Request("http://localhost/api/mcp"),
      {}
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(503);
      await expect(result.response.json()).resolves.toMatchObject({
        error: "MCP endpoint is disabled",
      });
    }
  });

  it("returns 401 for missing or invalid tokens", async () => {
    const env = { MCP_API_TOKEN: "single-token" };

    const missing = await authenticateMcpRequest(new Request("http://localhost/api/mcp"), env);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.response.status).toBe(401);

    const invalid = await authenticateMcpRequest(
      new Request("http://localhost/api/mcp", {
        headers: { authorization: "Bearer wrong-token" },
      }),
      env
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.response.status).toBe(401);
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });

  it("maps a multi-user token to the matching LocalAdmin username", async () => {
    mocks.findUnique.mockResolvedValue({ id: "admin-alice", username: "alice" });

    const result = await authenticateMcpRequest(
      new Request("http://localhost/api/mcp", {
        headers: { authorization: "Bearer secret1" },
      }),
      { MCP_API_TOKENS: "alice:secret1,bob:secret2" }
    );

    expect(result).toEqual({ ok: true, admin: { id: "admin-alice", username: "alice" } });
    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: { username: "alice" },
      select: { id: true, username: true },
    });
  });

  it("uses the earliest LocalAdmin for a single-user token without owner username", async () => {
    mocks.findFirst.mockResolvedValue({ id: "admin-first", username: "first" });

    const result = await authenticateMcpRequest(
      new Request("http://localhost/api/mcp", {
        headers: { authorization: "Bearer single-token" },
      }),
      { MCP_API_TOKEN: "single-token" }
    );

    expect(result).toEqual({ ok: true, admin: { id: "admin-first", username: "first" } });
    expect(mocks.findFirst).toHaveBeenCalledWith({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, username: true },
    });
  });

  it("returns 401 when the mapped admin does not exist", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const result = await authenticateMcpRequest(
      new Request("http://localhost/api/mcp", {
        headers: { authorization: "Bearer secret1" },
      }),
      { MCP_API_TOKENS: "alice:secret1" }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });
});

import { createHash, timingSafeEqual } from "node:crypto";
import { prisma } from "./prisma";

export type McpAdminIdentity = {
  id: string;
  username: string;
};

export type McpTokenEntry = {
  username?: string;
  token: string;
};

export type McpEnv = Record<string, string | undefined>;

export type McpTokenConfig = {
  enabled: boolean;
  entries: McpTokenEntry[];
};

export type McpAuthResult =
  | { ok: true; admin: McpAdminIdentity }
  | { ok: false; response: Response };

function readEnv(env: McpEnv, name: string): string {
  const value = env[name];
  return typeof value === "string" ? value.trim() : "";
}

export function parseMcpTokenConfig(env: McpEnv = process.env): McpTokenConfig {
  const entries: McpTokenEntry[] = [];
  const multi = readEnv(env, "MCP_API_TOKENS");
  if (multi) {
    for (const segment of multi.split(",")) {
      const item = segment.trim();
      if (!item) continue;
      const separator = item.indexOf(":");
      if (separator <= 0) continue;
      const username = item.slice(0, separator).trim();
      const token = item.slice(separator + 1).trim();
      if (!username || !token) continue;
      entries.push({ username, token });
    }
  }

  const single = readEnv(env, "MCP_API_TOKEN");
  if (single) {
    const ownerUsername = readEnv(env, "MCP_OWNER_USERNAME");
    entries.push(ownerUsername ? { username: ownerUsername, token: single } : { token: single });
  }

  return { enabled: entries.length > 0, entries };
}

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function findMatchingMcpToken(
  presentedToken: string,
  entries: readonly McpTokenEntry[]
): McpTokenEntry | null {
  const presentedDigest = sha256Digest(presentedToken);
  let matched: McpTokenEntry | null = null;
  for (const entry of entries) {
    const expectedDigest = sha256Digest(entry.token);
    if (timingSafeEqual(presentedDigest, expectedDigest) && matched === null) {
      matched = entry;
    }
  }
  return matched;
}

export function extractMcpBearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token || null;
}

function unauthorizedResponse(): Response {
  return Response.json(
    { error: "Authentication required.", code: "UNAUTHORIZED" },
    { status: 401, headers: { "WWW-Authenticate": "Bearer" } }
  );
}

async function resolveMcpAdmin(entry: McpTokenEntry): Promise<McpAdminIdentity | null> {
  const select = { id: true, username: true } as const;
  if (entry.username) {
    return prisma.localAdmin.findUnique({
      where: { username: entry.username },
      select,
    });
  }
  return prisma.localAdmin.findFirst({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select,
  });
}

export async function authenticateMcpRequest(
  request: Request,
  env: McpEnv = process.env
): Promise<McpAuthResult> {
  const config = parseMcpTokenConfig(env);
  if (!config.enabled) {
    return {
      ok: false,
      response: Response.json(
        { error: "MCP endpoint is disabled", code: "MCP_DISABLED" },
        { status: 503 }
      ),
    };
  }

  const token = extractMcpBearerToken(request.headers.get("authorization"));
  if (!token) return { ok: false, response: unauthorizedResponse() };

  const matched = findMatchingMcpToken(token, config.entries);
  if (!matched) return { ok: false, response: unauthorizedResponse() };

  const admin = await resolveMcpAdmin(matched);
  if (!admin) return { ok: false, response: unauthorizedResponse() };

  return { ok: true, admin };
}

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { authenticateMcpRequest, type McpAdminIdentity } from "@local/lib/mcp-auth";
import {
  McpToolError,
  getMcpSubscriptionConfig,
  listMcpSubscriptions,
  patchMcpSubscriptionConfig,
  previewMcpSubscriptionYaml,
  searchMcpRules,
} from "@local/lib/mcp-service";

export const runtime = "nodejs";

type McpToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

function jsonToolResult(data: unknown): McpToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
  };
}

function errorToolResult(error: unknown): McpToolResult {
  const message = error instanceof McpToolError ? error.message : "Tool execution failed.";
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

function createMcpServer(admin: McpAdminIdentity): McpServer {
  const server = new McpServer({ name: "subboost", version: "1.0.0" });

  server.registerTool(
    "list_subscriptions",
    {
      title: "List subscriptions",
      description: "List redacted subscription summaries for the authenticated user.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        return jsonToolResult(await listMcpSubscriptions(admin.id));
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.registerTool(
    "get_subscription_config",
    {
      title: "Get subscription config",
      description: "Get a redacted subscription configuration and its node catalog.",
      inputSchema: {
        subscriptionId: z.string().min(1),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ subscriptionId }) => {
      try {
        return jsonToolResult(await getMcpSubscriptionConfig(admin.id, subscriptionId));
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.registerTool(
    "patch_subscription_config",
    {
      title: "Patch subscription config",
      description:
        "Patch whitelisted subscription configuration keys after validation. Sensitive fields are never accepted.",
      inputSchema: {
        subscriptionId: z.string().min(1),
        patch: z.record(z.string(), z.unknown()),
        dryRun: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ subscriptionId, patch, dryRun }) => {
      try {
        return jsonToolResult(
          await patchMcpSubscriptionConfig(admin.id, { subscriptionId, patch, dryRun })
        );
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.registerTool(
    "preview_subscription_yaml",
    {
      title: "Preview subscription YAML",
      description: "Generate a redacted Clash YAML preview from stored subscription data.",
      inputSchema: {
        subscriptionId: z.string().min(1),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ subscriptionId }) => {
      try {
        return jsonToolResult(await previewMcpSubscriptionYaml(admin.id, subscriptionId));
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.registerTool(
    "search_rules",
    {
      title: "Search rules",
      description: "Search the built-in rule catalog.",
      inputSchema: {
        query: z.string(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) => {
      try {
        return jsonToolResult(await searchMcpRules({ query, limit }));
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  return server;
}

function methodNotAllowedResponse(): Response {
  return Response.json(
    {
      error: "Method not allowed. Use POST for stateless Streamable HTTP MCP requests.",
      code: "METHOD_NOT_ALLOWED",
    },
    { status: 405, headers: { Allow: "POST" } }
  );
}

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticateMcpRequest(request);
  if (!auth.ok) return auth.response;

  const server = createMcpServer(auth.admin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await transport.close();
    await server.close();
  }
}

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticateMcpRequest(request);
  if (!auth.ok) return auth.response;
  return methodNotAllowedResponse();
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await authenticateMcpRequest(request);
  if (!auth.ok) return auth.response;
  return methodNotAllowedResponse();
}

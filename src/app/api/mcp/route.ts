import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { isMcpAuthorized } from "@/lib/mcp-auth";
import { runMiuTool } from "@/lib/miu/tools";

/**
 * MCP endpoint for Claude (custom connector). The proxy lets this path through
 * without a login session, so the token check below is its only guard.
 * Read-only: do not add a tool here that writes to the database.
 */
const mcp = createMcpHandler(
  (server) => {
    server.registerTool(
      "get_today",
      {
        title: "Penjualan hari ini dan saldo kas",
        description: "Penjualan hari ini dan saldo kas saat ini beserta tanggal terakhir kas dicatat.",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async () => ({
        content: [{ type: "text", text: JSON.stringify(await runMiuTool("get_today", {})) }],
      }),
    );
  },
  { serverInfo: { name: "colorbosh", version: "0.1.0" } },
);

async function handler(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request.headers.get("authorization"), process.env.MCP_TOKEN)) {
    return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }
  return mcp(request);
}

export { handler as DELETE, handler as GET, handler as POST };

type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  run: (args: Record<string, unknown>) => Promise<Response>;
};
export async function rpc(
  body: Record<string, unknown>,
  name: string,
  tools: Tool[],
  version = "0.0.1",
) {
  const { id, method } = body;
  const send = (result: unknown) =>
    Response.json(
      { jsonrpc: "2.0", id, result },
      { headers: { "Cache-Control": "no-store" } },
    );
  const fail = (code: number, message: string) =>
    Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  if (body.jsonrpc !== "2.0" || typeof method !== "string")
    return fail(-32600, "Invalid request");
  if (id === undefined) return new Response(null, { status: 202 });
  if (method === "initialize")
    return send({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name, version },
    });
  if (method === "ping") return send({});
  if (method === "tools/list")
    return send({
      tools: tools.map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    });
  if (method !== "tools/call") return fail(-32601, "Unknown method");
  const params = body.params as {
    name: string;
    arguments?: Record<string, unknown>;
  };
  const tool = tools.find((t) => t.name === params?.name);
  if (!tool) return fail(-32602, "Unknown tool");
  const response = await tool.run(params.arguments ?? {});
  return send({
    isError: !response.ok,
    content: [{ type: "text", text: await response.text() }],
  });
}

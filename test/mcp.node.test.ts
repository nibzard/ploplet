// ABOUTME: Tests which JSON-RPC request ids the MCP endpoint answers and how
// ABOUTME: it answers the others.
import { expect, test } from "vitest";
import { rpc } from "../src/core/mcp";

const call = (body: unknown) =>
  rpc(body as Record<string, unknown>, "ploplet", []);

test("an id of any depth gets the invalid request answer", async () => {
  // The answer sends the id back. A deep one does not fit the call stack.
  const id = JSON.parse("[".repeat(5000) + "]".repeat(5000));
  const res = await call({ jsonrpc: "2.0", id, method: "ping" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32600, message: "Invalid request" },
  });
});

test("an id is a text, a number or null", async () => {
  for (const id of ["abc", 7, 1.5, null])
    expect(
      await (await call({ jsonrpc: "2.0", id, method: "ping" })).json(),
    ).toEqual({ jsonrpc: "2.0", id, result: {} });
  for (const id of [[1], { a: 1 }, true, false])
    expect(
      await (await call({ jsonrpc: "2.0", id, method: "ping" })).json(),
    ).toMatchObject({ id: null, error: { code: -32600 } });
});

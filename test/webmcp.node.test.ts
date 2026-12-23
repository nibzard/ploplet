import { expect, test, vi } from "vitest";
import { webTools } from "../src/core/ui";

const run = async (input: { fail?: number }) => {
  if (input.fail) throw new Error("Try b.md.");
  return input;
};
// Runs the page helper against each shape of the browser API.
const withRun = (window: object, document: object, console = {}) =>
  new Function(
    "window",
    "document",
    "console",
    "run",
    webTools + "return webTool('t',{description:'d',inputSchema:{}},run)",
  )(window, document, console, run) as Promise<void>;

test("a tool registers with the draft API before the Chrome API", async () => {
  const draft = vi.fn();
  const chrome = vi.fn();
  const context = { modelContext: { registerTool: chrome } };
  await withRun({ toolManager: { registerTool: draft } }, context);
  expect(draft).toHaveBeenCalledWith({
    name: "t",
    naturalLanguageProperties: { description: "d", inputSchema: {} },
    execute: expect.any(Function),
  });
  expect(chrome).not.toHaveBeenCalled();
  await withRun({}, context);
  expect(chrome).toHaveBeenCalledWith({
    name: "t",
    description: "d",
    inputSchema: {},
    execute: expect.any(Function),
  });
});

test("a browser without the API, or one that refuses, breaks nothing", async () => {
  await withRun({}, {});
  await withRun({}, { modelContext: {} });
  const warn = vi.fn();
  const registerTool = () => {
    throw new Error("refused");
  };
  await withRun({}, { modelContext: { registerTool } }, { warn });
  expect(warn).toHaveBeenCalledOnce();
});

test("a failed call returns its message, because the browser hides errors", async () => {
  const registerTool = vi.fn();
  await withRun({}, { modelContext: { registerTool } });
  const { execute } = registerTool.mock.calls[0][0];
  expect(await execute({ ok: 1 })).toEqual({ ok: 1 });
  expect(await execute({ fail: 1 })).toEqual({ error: "Try b.md." });
});

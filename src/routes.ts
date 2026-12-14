import { examplePage, gallery } from "./examples";
import type { Env } from "./index";
import { read, readLink, publish, upload } from "./handlers/publish";
import { asset, view } from "./handlers/view";
import { code, page } from "./core/ui";
import { brand } from "./brand";
import { rpc } from "./core/mcp";
import { hash } from "./core/auth";
import { error, missing, limits } from "./core/ax";

const viewer =
  /^\/(?:p\/([a-f\d-]+)|([a-z]{5,6}-[A-Za-z0-9_-]{22}))(?:\.(json|md)|\/(live))?$/;
const schema = {
  type: "object",
  required: ["files"],
  properties: {
    files: {
      type: "object",
      additionalProperties: {
        oneOf: [
          { type: "string" },
          {
            type: "object",
            properties: { base64: { type: "string" } },
            required: ["base64"],
          },
          {
            type: "object",
            properties: {
              sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
              size: { type: "integer", minimum: 0 },
            },
            required: ["sha256", "size"],
          },
        ],
      },
    },
    title: { type: "string" },
    entry: { type: "string" },
    id: { type: "string" },
    write_token: { type: "string" },
    expected_version: { type: "integer" },
    retry_key: { type: "string" },
  },
};
export async function route(req: Request, env: Env): Promise<Response> {
  const { origin, hostname, pathname: path } = new URL(req.url);
  if (env.APP_ORIGIN === env.PREVIEW_ORIGIN) return missing();
  // A local port forward preserves the browser's port in the Host header.
  // Allow only static discovery pages through loopback aliases.
  const discovery = ["/", "/SKILL.md", "/agents.txt", "/llms.txt"].includes(
    path,
  );
  const localGet =
    env.APP_ORIGIN === "http://127.0.0.1:8787" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(hostname) &&
    req.method === "GET";
  const localPage = localGet && discovery;
  if (
    localGet &&
    origin !== env.APP_ORIGIN &&
    /^\/examples\/[a-z]+(?:\.md)?$/.test(path)
  )
    return Response.redirect(
      env.APP_ORIGIN + path + new URL(req.url).search,
      302,
    );
  if (
    req.method === "GET" &&
    path.startsWith("/examples/") &&
    (origin === env.APP_ORIGIN || origin === env.PREVIEW_ORIGIN)
  )
    return examplePage(req, env);
  if (!localPage && origin === env.PREVIEW_ORIGIN) {
    if (
      req.method === "GET" &&
      ["/pdf.min.mjs", "/pdf.worker.min.mjs"].includes(path)
    ) {
      const file = await env.ASSETS.fetch(req.url);
      if (!file.ok) return missing();
      return new Response(file.body, {
        headers: {
          "Content-Type": "text/javascript",
          "Access-Control-Allow-Origin": "*",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    // Wrangler advertises localhost, which is reserved for local previews.
    if (
      origin === "http://localhost:8787" &&
      env.APP_ORIGIN === "http://127.0.0.1:8787" &&
      req.method === "GET" &&
      viewer.test(path) &&
      !path.endsWith("/live")
    ) {
      return Response.redirect(
        env.APP_ORIGIN + path + new URL(req.url).search,
        302,
      );
    }
    const match = path.match(/^\/v\/([a-zA-Z0-9_-]+)\/(\d+)\/(.+)$/);
    if (!match || req.method !== "GET") return missing();
    const row = await readLink(env, match[1], Number(match[2]));
    if (!row) return missing();
    let name;
    try {
      name = decodeURIComponent(match[3]);
    } catch {
      return missing();
    }
    return asset(env, row, name, req);
  }
  if (!localPage && origin !== env.APP_ORIGIN) return missing();
  const markdown = req.headers.get("Accept")?.includes("text/markdown");
  const example = `curl -sS ${env.APP_ORIGIN}/v1/publish -H 'Content-Type: application/json' -d '{"files":{"index.html":"<h1>Hello, world!</h1>"}}'`;
  const skill = `---\nname: ploplet\ndescription: Publish files to an unlisted link.\n---\n# Ploplet\n\nUse only with permission. Anyone with the URL can read all files for ${limits.hours} hours. Keep write_token and retry_key private. Share only url when status is ready. Use the complete returned link. Do not construct it from id.\n\n${example}\n\n## Larger files\n\nInline content is limited to ${limits.inline_bytes} bytes per request. A version can hold up to ${limits.files} files and ${limits.version_bytes / 1048576} MiB. Never print a large file into the request. If you can run commands, use the CLI or this flow:\n\n1. Describe each large file as {"sha256":"<hex digest>","size":<bytes>} in files. Send a random retry_key.\n2. The response has status pending and an uploads list. For each item run: curl -sS -T <file> <url>\n3. Send the same request again with the same retry_key. The response has status ready and the url.\n\nIf you cannot read local files, ask the user to run the CLI. For updates include id, write_token, expected_version and a fresh random retry_key. Claims are unavailable.\n`;
  if (req.method === "POST" && (path === "/v1/publish" || path === "/mcp")) {
    if (req.headers.has("Origin") && req.headers.get("Origin") !== origin)
      return missing();
    if (!req.headers.get("Content-Type")?.startsWith("application/json"))
      return error(415, "json", "Send application/json.");
    if (!req.body) return error(400, "body", "Supply JSON.");
    const reader = req.body.getReader();
    const decoder = new TextDecoder();
    let raw = "",
      size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 256 * 1024)
        return error(413, "size", "Request exceeds 256 KiB.");
      raw += decoder.decode(value, { stream: true });
    }
    let data;
    try {
      data = JSON.parse(raw + decoder.decode());
    } catch {
      return error(400, "json", "Invalid JSON.");
    }
    if (!data || typeof data !== "object" || Array.isArray(data))
      return error(400, "body", "Supply a JSON object.");
    const run = (args: Record<string, unknown>) =>
      publish(env, req.headers.get("CF-Connecting-IP") ?? "local", args);
    if (path === "/v1/publish") return run(data);
    return rpc(data, "ploplet", [
      {
        name: "ploplet_publish",
        description:
          "Publish files via POST /v1/publish. Inline content max 30720 bytes. For larger files send { sha256, size }, PUT the bytes to each returned upload url, then repeat with the same retry_key. Keep write_token private.",
        inputSchema: schema,
        run,
      },
      {
        name: "ploplet_status",
        description: "Check the latest version by id.",
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        run: async (args) => {
          const row = typeof args.id === "string" && (await read(env, args.id));
          return row
            ? Response.json({
                status: "ready",
                version: row.version,
                expires_at: new Date(row.expires).toISOString(),
              })
            : missing();
        },
      },
    ]);
  }
  if (req.method === "PUT" && path.startsWith("/v1/uploads/")) {
    if (req.headers.has("Origin") && req.headers.get("Origin") !== origin)
      return missing();
    return upload(env, path.slice("/v1/uploads/".length), req);
  }
  if (req.method !== "GET") return error(405, "method", "Method unavailable.");
  if (path === "/" && !markdown)
    return page(brand, {
      nav: `<a href="/SKILL.md">Agent instructions</a>`,
      body: home(
        `Read ${env.APP_ORIGIN}/SKILL.md and publish what you just made with Ploplet.`,
      ),
    });
  if (discovery)
    return new Response(skill, {
      headers: {
        "Content-Type":
          req.headers.get("Accept")?.includes("text/html") && !markdown
            ? "text/plain;charset=utf-8"
            : "text/markdown;charset=utf-8",
        Vary: "Accept",
      },
    });
  if (path === "/health") return Response.json({ ok: true });
  if (path === "/v1/limits") return Response.json(limits);
  if (path === "/.well-known/ploplet.json")
    return Response.json({
      publish: "/v1/publish",
      skill: "/SKILL.md",
      mcp: "/mcp",
      limits,
    });
  if (path === "/.well-known/agent-skills/index.json")
    return Response.json({
      skills: [
        {
          name: "ploplet",
          url: origin + "/SKILL.md",
          sha256: await hash(skill),
        },
      ],
    });
  if (path === "/robots.txt")
    return new Response("User-agent: *\nDisallow: /\n");
  if (path === "/openapi.json")
    return Response.json({
      openapi: "3.1.0",
      info: { title: "Ploplet", version: "0.0.1" },
      paths: {
        "/v1/publish": {
          post: {
            requestBody: { content: { "application/json": { schema } } },
            responses: { 200: { description: "Ready" } },
          },
        },
      },
    });
  const match = path.match(viewer);
  if (!match) return missing();
  const row = await readLink(env, match[1] ?? match[2]);
  if (
    !row &&
    !match[3] &&
    !match[4] &&
    !markdown &&
    req.headers.get("Accept")?.includes("text/html")
  )
    return page(brand, {
      status: 404,
      title: "Link unavailable",
      body: `<section class="wrap"><p class="small muted">404</p><h1 style="margin-top:8px">This link is unavailable.</h1><p class="lede">The link may have expired or been copied only in part. Check the full address or ask the sender for a fresh link.</p><div class="row" style="margin-top:28px"><a class="btn primary" href="/">Make a Plop</a><a class="btn secondary" href="/examples/rayuka">See an example</a></div></section>`,
    });
  if (!row) return missing();
  if (match[4]) {
    if (req.headers.get("Origin") !== origin) return missing();
    const headers = new Headers(req.headers);
    headers.set("Expires-At", String(row.expires));
    return env.ROOM.getByName(row.id).fetch(new Request(req, { headers }));
  }
  return view(env, row, match[3] ?? (markdown ? "md" : ""));
}

const home = (prompt: string) => `
<section class="wrap">
  <h1>Share a file from your agent with a single link.</h1>
  <p class="lede">Your agent made a report, a chart or a small site. Publish it, then open it on your phone or send it to anyone.</p>
  ${code(prompt, "Paste this into your agent")}
  <p class="meta">No account · Unlisted · ${limits.hours} hours. Anyone with the full link can read the files.</p>
  <h2>Examples</h2>
  <ul class="list">${gallery}</ul>
  <h2>How it works</h2>
  <ol class="steps">
    <li>Paste the prompt into your agent.</li>
    <li>The agent reads the instructions and uploads your files.</li>
    <li>You get a link. When the agent publishes again, readers see the update at the same link.</li>
  </ol>
  <p class="meta">Up to ${limits.files} files and ${limits.version_bytes / 1048576} MB per Plop.</p>
</section>`;

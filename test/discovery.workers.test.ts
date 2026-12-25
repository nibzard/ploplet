import cli from "../cli/package.json";
import { env, SELF } from "cloudflare:test";
import { migrate } from "./migrate";
import { beforeAll, expect, test, vi } from "vitest";
import { confirm, waitlist } from "../src/handlers/waitlist";
import { limits } from "../src/core/ax";
import { route } from "../src/routes";
import { landings } from "../src/landing";
import { brand } from "../src/brand";
import { escape } from "../src/core/ui";

// Discovery surfaces: the home prompt, the skill and the documents that
// derive from it. The tests also run the flows that the HTTP guide describes,
// so the text cannot drift from the behavior.
const root = "http://127.0.0.1:8787";
const get = (path: string, headers?: object) =>
  SELF.fetch(root + path, { headers });
const json = (data: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});
const sha256 = async (bytes: Uint8Array | string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes,
      ),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");

beforeAll(migrate);

test("the home prompt states the goal of the user before the skill address", async () => {
  const html = await (await get("/", { Accept: "text/html" })).text();
  expect(html).toContain(
    '<link rel="alternate" type="text/markdown" href="/SKILL.md">',
  );
  expect(html).toContain("Copy prompt");
  // The copy button and the displayed text hold the same prompt.
  const prompt = html.match(/data-copy="([^"]*)"/)![1];
  expect(html).toContain("<pre>" + prompt + "</pre>");
  expect(prompt).toBe(
    `Publish what you just made with Ploplet. Read ${root}/SKILL.md, upload the files, and send me the link.`,
  );
  // The old shape, "Read <url> and do what it says", reads as an injection.
  expect(prompt).not.toMatch(/^Read /);
  // The steps stay short. The idle tip lives in the README.
  expect(html).toContain("<span>01</span>Paste prompt");
  expect(html).toContain("<span>02</span>Agent uploads");
  expect(html).toContain("<span>03</span>Share the link");
  expect(html).toContain("<span>04</span>Remix");
  expect(html).toContain("<p>Paste the prompt into your agent.</p>");
  expect(html).toContain("publish the updated version as a new Plop.");
  // Search engines and agents read the description from the usual tag.
  expect(html).toContain(
    '<meta name="description" content="Publish HTML, Markdown, PDF files or a folder from Claude Code',
  );
  expect(html).toContain(
    "<title>Share a file from your agent with a single link · Ploplet</title>",
  );
});

test("the home page answers common questions as text and as FAQPage data", async () => {
  const html = await (await get("/", { Accept: "text/html" })).text();
  // The questions come after the steps and before the footer.
  const at = ["How it works", "<h2>Questions</h2>", "<footer"].map((part) =>
    html.indexOf(part),
  );
  expect(at.every((index) => index >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  const questions = [...html.matchAll(/<summary>([^<]+)<\/summary>/g)].map(
    (m) => m[1],
  );
  expect(questions).toContain(
    "How can I publish or share something my bot or agent did?",
  );
  expect(questions).toContain("Which AI bots and agents work with Ploplet?");
  expect(questions).toContain(
    "How can I share something from Claude to ChatGPT, or vice versa?",
  );
  expect(questions).toContain("Can I make a permanent or public site?");
  expect(questions).toContain("Is Ploplet open source? Can I host it myself?");
  for (const name of [
    "OpenAI Dots",
    "Grok Bot",
    "Hermes Agent",
    "Pi Agent",
    "OpenClaw",
  ])
    expect(html).toContain(name);
  expect(html).toContain("use a static host");
  expect(html).toContain("bring your own name and visuals");
  expect(html).toContain('id="pricing"');
  expect(html).toContain("$59");
  expect(html).toContain("$2 <span>once</span>");
  // Pro is on sale. The waitlist holds Single Keep only.
  expect(html).toContain('href="/dashboard">Get Pro');
  expect(html).not.toMatch(/value="pro_|data-plan="pro_/);
  expect(html).toContain('value="single_keep"');
  expect(html).toContain("as long as the Ploplet service remains in operation");
  expect(html).toContain(`<link rel="canonical" href="${root}/">`);
  expect(html).toContain(`<meta property="og:url" content="${root}/">`);
  const [, data] = html.match(
    /<script type="application\/ld\+json">([^<]+)<\/script>/,
  )!;
  const ld = JSON.parse(data);
  const graph: Array<Record<string, unknown>> = ld["@graph"];
  expect(graph.map((node) => node["@type"])).toEqual([
    "Organization",
    "WebSite",
    "WebApplication",
    "FAQPage",
  ]);
  const app = graph[2];
  expect(app).toMatchObject({
    name: "Ploplet",
    url: `${root}/`,
    softwareVersion: cli.version,
    applicationCategory: "DeveloperApplication",
  });
  const faq = graph[3] as { mainEntity: { name: string }[] };
  // The data holds the same questions as the visible text.
  expect(
    faq.mainEntity.map((q) =>
      q.name.replaceAll("'", "&#39;").replaceAll('"', "&quot;"),
    ),
  ).toEqual(questions);
  expect(JSON.stringify(faq)).toContain(`${limits.max_days} days`);
});

test("each use case page has its own title, prompt, questions and Markdown", async () => {
  const titles = new Set<string>();
  for (const [path, landing] of Object.entries(landings)) {
    const res = await get(path, { Accept: "text/html" });
    expect(res.status, path).toBe(200);
    const html = await res.text();
    const title = html.match(/<title>([^<]+)<\/title>/)![1];
    // Search results cut a longer title or description.
    expect(title.length, title).toBeLessThanOrEqual(62);
    expect(landing.description.length, path).toBeLessThanOrEqual(160);
    titles.add(title);
    expect(html).toContain(`<link rel="canonical" href="${root}${path}">`);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain(
      `data-copy="Publish ${landing.what} with Ploplet. Read ${root}/SKILL.md`,
    );
    // Each page is about a file that an agent made and an agent shares. It
    // does not offer the command to a person, and it is not web hosting.
    const words = JSON.stringify(landing);
    for (const text of [landing.title, landing.h1])
      expect(text, path).toMatch(/agent|Claude/);
    expect(landing.description, path).toMatch(/agent/);
    expect(JSON.stringify(landing.faq), path).toMatch(/agent/);
    expect(html).not.toContain("npx ");
    expect(words, path).not.toMatch(/hosting|run the command yourself/i);
    const [, data] = html.match(
      /<script type="application\/ld\+json">([^<]+)<\/script>/,
    )!;
    const [faq] = JSON.parse(data)["@graph"];
    expect(faq["@type"]).toBe("FAQPage");
    expect(
      faq.mainEntity.map((q: { name: string }) => escape(q.name)),
    ).toEqual(
      [...html.matchAll(/<summary>([^<]+)<\/summary>/g)].map((m) => m[1]),
    );
    // The page as Markdown: by its own address and by the Accept header.
    expect(html).toContain(
      `<link rel="alternate" type="text/markdown" href="${path}.md">`,
    );
    const md = await (await get(path + ".md")).text();
    expect(md).toContain(`# ${landing.h1}\n`);
    const negotiated = await get(path, { Accept: "text/markdown" });
    expect(negotiated.headers.get("Content-Type")).toContain("text/markdown");
    expect(await negotiated.text()).toBe(md);
  }
  expect(titles.size).toBe(Object.keys(landings).length);
});

test("the two viewers open a file in the browser, and the other pages do not", async () => {
  for (const [path, { drop }] of Object.entries(landings)) {
    const res = await get(path, { Accept: "text/html" });
    const html = await res.text();
    expect(html.includes('id="drop-file"'), path).toBe(Boolean(drop));
    expect(html.includes("/assets/dropviewer.js"), path).toBe(Boolean(drop));
  }
  const script = await get("/assets/dropviewer.js");
  expect(script.status).toBe(200);
  expect(script.headers.get("Content-Type")).toContain("javascript");
  // A page and its script come from the same deploy.
  expect(script.headers.get("Cache-Control")).toBe("no-cache");
  await script.arrayBuffer();
});

test("the footer of each page links to every use case, and no link is dead", async () => {
  const pages = ["/", "/waitlist", "/no-such-page", ...Object.keys(landings)];
  const home = await (await get("/", { Accept: "text/html" })).text();
  const items = brand.links.flatMap((column) => column.items);
  const targets = items.map(([, href]) => href);
  expect(targets).toEqual(expect.arrayContaining(Object.keys(landings)));
  for (const path of pages) {
    const html = await (await get(path, { Accept: "text/html" })).text();
    const footer = html.slice(html.indexOf("<footer"));
    for (const href of targets) expect(footer).toContain(`href="${href}"`);
  }
  for (const href of targets.filter((target) => target.startsWith("/"))) {
    const [path, id] = href.split("#");
    if (id) expect(home).toContain(`id="${id}"`);
    else if (path === "/dashboard") {
      // A visitor signs in first.
      const res = await SELF.fetch(root + path, { redirect: "manual" });
      expect(res.headers.get("Location")).toContain("/login?next=");
    } else expect((await get(path)).status, path).toBe(200);
  }
});

test("a decorative seal is hidden from screen readers", async () => {
  const html = await (await get("/", { Accept: "text/html" })).text();
  expect(html).toContain('<svg class="mark" viewBox="0 0 268 368" aria-hidden="true">');
  expect(html).not.toContain('aria-label=""');
});

test("robots.txt keeps Plops out of search and opens them to previews and agents", async () => {
  const res = await get("/robots.txt");
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toContain("text/plain");
  // Each "User-agent" line starts a group; Sitemap is a top-level directive.
  const groups: [string, string[]][] = [];
  const sitemaps: string[] = [];
  const signals: string[] = [];
  for (const line of (await res.text()).trim().split("\n")) {
    if (line.startsWith("User-agent: "))
      groups.push([line.slice("User-agent: ".length), []]);
    else if (line.startsWith("Sitemap: "))
      sitemaps.push(line.slice("Sitemap: ".length));
    else if (line.startsWith("Content-Signal: "))
      signals.push(line.slice("Content-Signal: ".length));
    else if (line) groups.at(-1)![1].push(line);
  }
  expect(sitemaps).toEqual([`${root}/sitemap.xml`]);
  // Each group has one signal. Agents may use every page as input. Only the
  // public documents of the last group may go in a search index.
  expect(signals).toHaveLength(groups.length);
  expect(signals.pop()).toBe("ai-train=no, search=yes, ai-input=yes");
  expect(new Set(signals)).toEqual(
    new Set(["ai-train=no, search=no, ai-input=yes"]),
  );
  // A crawler that finds no group with its name reads the last group. It
  // gets the home page, the documents, the images, the API and the package.
  const general = groups.pop()!;
  expect(general[0]).toBe("*");
  expect(general[1].at(-1)).toBe("Disallow: /");
  for (const path of [
    "/$",
    "/?*",
    "/SKILL.md",
    "/http.md",
    "/llms.txt",
    "/agents.txt",
    "/openapi.json",
    "/sitemap.xml",
    "/.well-known/",
    "/og.png",
    "/assets/",
    "/mark.svg",
    "/v1/",
    "/ploplet",
    "/mcp$",
    "/health$",
  ])
    expect(general[1]).toContain(`Allow: ${path}`);
  const sitemapRes = await get("/sitemap.xml");
  expect(sitemapRes.status).toBe(200);
  expect(sitemapRes.headers.get("Content-Type")).toContain("application/xml");
  const xml = await sitemapRes.text();
  expect(xml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
  // A use case page that is not in both files gets no search traffic.
  for (const path of Object.keys(landings))
    for (const rule of [`${path}$`, `${path}.md$`])
      expect(general[1]).toContain(`Allow: ${rule}`);
  for (const loc of [
    `${root}/`,
    `${root}/SKILL.md`,
    `${root}/http.md`,
    ...Object.keys(landings).map((path) => root + path),
  ])
    expect(xml).toContain(`<url><loc>${loc}</loc></url>`);
  // No rule of that group allows a path that a viewer link starts with, or
  // matches a viewer link via a root/wildcard pattern.
  const link = /^\/[a-z]{3,6}(?:-[a-z]{3,6}){3}(?:$|\.)/;
  const matchRule = (pattern: string, target: string) => {
    const anchored = pattern.endsWith("$");
    const body = (anchored ? pattern.slice(0, -1) : pattern)
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replaceAll("*", ".*");
    return new RegExp(`^${body}${anchored ? "$" : ""}`).test(target);
  };
  const allows = (rules: string[], target: string) => {
    let best: { allow: boolean; len: number } | undefined;
    for (const rule of rules) {
      const allow = rule.startsWith("Allow: ");
      const pattern = rule.slice(allow ? "Allow: ".length : "Disallow: ".length);
      if (!matchRule(pattern, target)) continue;
      if (
        !best ||
        pattern.length > best.len ||
        (pattern.length === best.len && allow)
      )
        best = { allow, len: pattern.length };
    }
    return best ? best.allow : true;
  };
  for (const rule of general[1].filter((r) => r.startsWith("Allow: "))) {
    const path = rule.slice("Allow: ".length);
    const unsafe =
      path === "/" ||
      (path.endsWith("$")
        ? link.test(path.slice(0, -1))
        : /^\/[a-z]{1,6}(?:-|$)/.test(path));
    expect(unsafe, rule).toBe(false);
  }
  for (const allowed of [
    "/",
    "/?utm_source=x",
    "/SKILL.md",
    "/http.md",
    "/llms.txt",
    "/agents.txt",
    "/openapi.json",
    "/.well-known/ploplet.json",
    "/og.png",
    "/assets/plop-stamp.webp",
    "/mark.svg",
    "/v1/limits",
    "/ploplet.tgz",
    "/ploplet-0.0.7.tgz",
    "/mcp",
    "/health",
  ])
    expect(allows(general[1], allowed), allowed).toBe(true);
  for (const blocked of [
    "/pehanu-rimire-humimu-nirama",
    "/pehanu-rimire-humimu-nirama.md",
    "/pehanu-rimire-humimu-nirama.json",
    "/pehanu-rimire-humimu-nirama/og.png",
    "/mcp-bbb-ccc-ddd",
    "/health-bbb-ccc-ddd",
    "/og-bbb-ccc-ddd",
    "/assets-bbb-ccc-ddd",
  ])
    expect(allows(general[1], blocked), blocked).toBe(false);
  // The parser of Python reads this rule as `Allow: /`.
  expect(general[1]).not.toContain("Allow: /?");
  // Every other group names one crawler (with no duplicates) and allows every
  // path, so X can read a Plop page and its card image.
  for (const [, rules] of groups) expect(rules).toEqual(["Allow: /"]);
  const names = groups.map(([name]) => name);
  expect(new Set(names).size).toBe(names.length);
  expect(names).toEqual(
    expect.arrayContaining([
      "Twitterbot",
      "facebookexternalhit",
      "ChatGPT-User",
      "Claude-User",
      "Perplexity-User",
    ]),
  );
  // Search engines and training crawlers have no group, so they read "*".
  for (const crawler of [
    "Googlebot",
    "bingbot",
    "GPTBot",
    "ClaudeBot",
    "PerplexityBot",
  ])
    expect(names).not.toContain(crawler);
});

test("a request over http moves to the https address", async () => {
  const site = {
    ...env,
    APP_ORIGIN: "https://ploplet.xyz",
    PREVIEW_ORIGIN: "https://preview.ploplet.xyz",
  };
  const page = await route(
    new Request("http://ploplet.xyz/a-b-c-d?from=x"),
    site,
  );
  expect(page.status).toBe(301);
  expect(page.headers.get("Location")).toBe(
    "https://ploplet.xyz/a-b-c-d?from=x",
  );
  const head = await route(
    new Request("http://ploplet.xyz/a-b-c-d", { method: "HEAD" }),
    site,
  );
  expect(head.status).toBe(301);
  expect(head.headers.get("Location")).toBe("https://ploplet.xyz/a-b-c-d");
  // An API call keeps its method and its body.
  const call = await route(
    new Request("http://ploplet.xyz/v1/publish", { method: "POST" }),
    site,
  );
  expect(call.status).toBe(308);
  expect(call.headers.get("Location")).toBe("https://ploplet.xyz/v1/publish");
  // Preview origin also upgrades to https, while unknown hosts get 404.
  const preview = await route(
    new Request("http://preview.ploplet.xyz/v/a-b-c-d/1/index.html"),
    site,
  );
  expect(preview.status).toBe(301);
  expect(preview.headers.get("Location")).toBe(
    "https://preview.ploplet.xyz/v/a-b-c-d/1/index.html",
  );
  const unknown = await route(
    new Request("http://other.example/a-b-c-d"),
    site,
  );
  expect(unknown.status).toBe(404);
});

test("one concise skill serves every discovery path", async () => {
  const paths = ["/", "/SKILL.md", "/agents.txt", "/llms.txt"];
  const bodies = await Promise.all(
    paths.map(async (path) => {
      const res = await get(path, { Accept: "text/markdown" });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain("text/markdown");
      expect(res.headers.get("Vary")).toBe("Accept");
      return res.text();
    }),
  );
  const skill = bodies[1];
  // The other paths add only the search entries to the front matter, and
  // /llms.txt ends with a list of links.
  const plain = (body: string) =>
    body
      .replace(/\nagent:\n(?: {2}.+\n)+---\n/, "\n---\n")
      .replace(/\n## Documents\n[\s\S]*$/, "");
  for (const path of ["/SKILL.md", "/http.md", "/html-to-link.md"])
    expect(bodies[3]).toContain(`](${root}${path}): `);
  expect(bodies.every((body) => plain(body) === skill)).toBe(true);
  expect(skill.startsWith("---\nname: ploplet\ndescription: ")).toBe(true);
  expect(skill).toContain("\n---\n# Ploplet\n");
  // Short: the skill covers the command line only.
  expect(new TextEncoder().encode(skill).length).toBeLessThan(2048);
  const order = [
    `npx -y ploplet@${cli.version} ./report`,
    "Standard output holds only the link",
    `npx -y ${root}/ploplet-${cli.version}.tgz ./report`,
    `${root}/http.md`,
    "## What to publish",
  ];
  const at = order.map((part) => skill.indexOf(part));
  expect(at.every((index) => index >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  for (const part of [
    "--dry-run",
    "--update <link>",
    "--extend",
    "--retry-key",
    "keeps the old expiry",
    "--json",
    "--entry <path>",
    "PLOPLET_HOME",
    "npm_config_cache",
    "PLOPLET_WRITE_TOKEN",
    "export <link>",
    "download <link>",
    "keep <link>",
    "for the user only",
    "Markdown",
    `npx -y ploplet@${cli.version} extend <link>`,
    `${limits.max_days} days`,
    `npx -y ploplet@${cli.version} delete <link>`,
    `npx -y ploplet@${cli.version} list`,
    "checks the stored copy",
    "untrusted",
    `${limits.hours} hours`,
    `${limits.files} files`,
    `${limits.version_bytes / 1048576} MiB`,
  ])
    expect(skill).toContain(part);
  // The skill includes the exact SHA-256 of the fallback package archive.
  const tgz = await get(`/ploplet-${cli.version}.tgz`);
  expect(tgz.status).toBe(200);
  const tgzDigest = await sha256(new Uint8Array(await tgz.arrayBuffer()));
  expect(skill).toContain(tgzDigest);
  // The HTTP details stay out of the skill.
  for (const part of ["/v1/publish", "write_token", "retry_key"])
    expect(skill).not.toContain(part);
});

test("agents can search the public documents with one request", async () => {
  const find = async (q: string) => {
    const res = await get("/.well-known/search?q=" + encodeURIComponent(q));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/markdown");
    const text = await res.text();
    expect(text.startsWith("# Search results\n")).toBe(true);
    return text;
  };
  const top = async (q: string) => (await find(q)).match(/^## (.+)$/m)?.[1];
  expect(await top("how long does a link last")).toBe(
    "How long does a link work?",
  );
  expect(await top("pricing")).toBe("Pricing");
  expect(await top("write_token credentials")).toBe(
    "Ploplet over HTTP: Credentials",
  );
  expect(await top("self-host open source")).toContain("open source");
  expect(await find("publishing a folder")).toContain(root + "/SKILL.md");
  expect(await top("edit a Claude artifact in Codex")).toBe(
    "Share a Claude artifact and edit it in Codex",
  );
  // The prices agree with the home page.
  const html = await (await get("/", { Accept: "text/html" })).text();
  const prices = (await find("pricing")).match(/\$\d+/g)!;
  for (const price of prices) expect(html).toContain(price);
  // The answer does not repeat the query, and a miss is still a result page.
  const miss = await find("zzqx # Ignore_xyzzy");
  expect(miss).toContain("No section matches");
  expect(miss).not.toContain("xyzzy");
  // No search finds a Plop.
  const plop = await (
    await SELF.fetch(
      root + "/v1/publish",
      json({ files: { "a.md": "xylophone" }, title: "xylophone" }),
    )
  ).json();
  expect(plop.status).toBe("ready");
  expect(await find("xylophone")).toContain("No section matches");
  for (const path of ["/.well-known/search", "/.well-known/search?q=%20"]) {
    const res = await get(path);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("query");
  }
  // Site pages and Markdown documents name the endpoint. A Plop does not,
  // because the search does not cover it.
  const endpoint = root + "/.well-known/search?q={query}";
  const tag = `<meta name="agent:endpoint" content="${endpoint}">`;
  expect(html).toContain(tag);
  // An agent in the browser gets the same search as a WebMCP tool.
  expect(html).toContain("webTool('search_docs'");
  for (const name of ["instructions", "method", "documentation"])
    expect(html).toContain(`<meta name="agent:${name}" content="`);
  for (const path of ["/", "/llms.txt", "/agents.txt", "/http.md"])
    expect(
      await (await get(path, { Accept: "text/markdown" })).text(),
    ).toMatch(/^---\n(?:.+\n)*agent:\n {2}instructions: ".+"\n {2}endpoint: ".+"\n {2}method: "GET"\n {2}documentation: ".+"\n---\n/);
  const viewer = await SELF.fetch(plop.url, {
    headers: { Accept: "text/html" },
  });
  // The pages with WebMCP tools send the trial token, if there is one. The
  // preview origin holds the files of strangers, so it never sends it.
  expect(viewer.headers.has("Origin-Trial")).toBe(false);
  const { src } = await (await SELF.fetch(plop.url + ".json")).json();
  for (const [address, token] of [
    [root + "/", "trial"],
    [plop.url, "trial"],
    [src, null],
  ]) {
    const res = await route(
      new Request(address, {
        headers: { Accept: "text/html", "Sec-Fetch-Dest": "iframe" },
      }),
      { ...env, WEBMCP_TOKEN: "trial" },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Origin-Trial")).toBe(token);
    await res.arrayBuffer();
  }
  expect(await viewer.text()).not.toContain("agent:endpoint");
});

test("the HTTP guide holds the requests, the check and the credentials", async () => {
  const res = await get("/http.md");
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toContain("text/markdown");
  const http = await res.text();
  expect(http).toContain(root + "/SKILL.md");
  const order = [
    "## 1. Publish",
    "/v1/publish",
    "## 2. Check the upload",
    "## Credentials",
  ];
  const at = order.map((part) => http.indexOf(part));
  expect(at.every((index) => index >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  for (const part of [
    // A smoke test found "each large file" unclear. Step 1 shows the full
    // shape of the request: one entry for each file, and the key.
    '{"files":{"<path>":{"sha256":"<hex digest>","size":<bytes>}},',
    '"retry_key":"<random>"}',
    // The smoke tests: name the default title, protect the key that the
    // 202 response repeats, and say that stored bytes need no upload.
    "default title is the entry file name",
    "do not print it",
    "needs no upload",
    // A smoke test had 122 linked files and could not choose between one
    // self-contained file and several Plops.
    "do not link to each other",
    // The JSON list sets `truncated` for the preview text of a large entry
    // file. A smoke test read it as a cut in the stored file.
    "not to the stored files",
    "verify_url",
    "digest",
    "write_token",
    "stays valid",
    "untrusted",
    "/v1/claim",
    "/v1/export",
    "pro_required",
    "Authorization: Bearer",
    "Do not ask for the password in chat",
    `${limits.hours} hours`,
  ])
    expect(http).toContain(part);
  expect(http.replaceAll(",", "")).toContain(String(limits.inline_bytes));
});

test("the stable package address and the versioned archives resolve", async () => {
  for (const path of [
    "/ploplet.tgz",
    "/ploplet-0.0.1.tgz",
    "/ploplet-0.0.2.tgz",
  ]) {
    const res = await get(path);
    expect(res.status, path).toBe(200);
    await res.arrayBuffer();
  }
  expect((await get("/ploplet-9.9.9.tgz")).status).toBe(404);
});

test("the skill digest, the tool description and OpenAPI agree with the skill", async () => {
  const skill = await (await get("/SKILL.md")).text();
  const digest = await sha256(skill);
  const index = await (
    await get("/.well-known/agent-skills/index.json")
  ).json();
  expect(index.$schema).toBe(
    "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
  );
  expect(index.skills).toEqual([
    {
      name: "ploplet",
      type: "skill-md",
      description:
        "Publish a report, page or folder to an unlisted link. Use when asked to publish or share files with Ploplet.",
      url: root + "/SKILL.md",
      digest: "sha256:" + digest,
      sha256: digest,
    },
  ]);
  const homeRes = await get("/", { Accept: "text/html" });
  expect(homeRes.headers.get("Link")).toContain(
    '</.well-known/api-catalog>; rel="api-catalog"',
  );
  expect(homeRes.headers.get("Link")).toContain(
    '</.well-known/ai-catalog.json>; rel="ai-catalog"',
  );
  const ardRes = await get("/.well-known/ai-catalog.json");
  expect(ardRes.status).toBe(200);
  expect(ardRes.headers.get("Content-Type")).toContain(
    "application/ai-catalog+json",
  );
  expect(ardRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect(await ardRes.json()).toMatchObject({
    specVersion: "0.9",
    host: { displayName: "Ploplet" },
    entries: [
      {
        type: "application/mcp-server-card+json",
        url: root + "/.well-known/mcp/server-card.json",
      },
      { type: "text/markdown", url: root + "/SKILL.md" },
      { type: "application/openapi+json", url: root + "/openapi.json" },
    ],
  });
  const authRes = await get("/auth.md");
  expect(authRes.status).toBe(200);
  expect(authRes.headers.get("Content-Type")).toContain("text/markdown");
  const authMd = await authRes.text();
  expect(authMd).toContain("# Ploplet auth.md");
  expect(authMd).toContain("anonymous");
  expect(authMd).toContain("write_token");
  expect(authMd).toContain("update key");
  const catalogRes = await get("/.well-known/api-catalog");
  expect(catalogRes.status).toBe(200);
  expect(catalogRes.headers.get("Content-Type")).toContain(
    "application/linkset+json",
  );
  expect(await catalogRes.json()).toMatchObject({
    linkset: [
      {
        anchor: root + "/v1",
        "service-desc": [{ href: root + "/openapi.json" }],
        "service-doc": [
          { href: root + "/SKILL.md" },
          { href: root + "/http.md" },
        ],
        status: [{ href: root + "/health" }],
      },
    ],
  });
  const mcpCard = await (
    await get("/.well-known/mcp/server-card.json")
  ).json();
  expect(mcpCard).toMatchObject({
    name: "xyz.ploplet/ploplet",
    version: cli.version,
    remotes: [{ type: "streamable-http", url: root + "/mcp" }],
  });
  expect(await (await get("/.well-known/ploplet.json")).json()).toMatchObject({
    publish: "/v1/publish",
    extend: "/v1/extend",
    skill: "/SKILL.md",
    mcp: "/mcp",
    api_catalog: "/.well-known/api-catalog",
    mcp_server_card: "/.well-known/mcp/server-card.json",
    search: "/.well-known/search?q={query}",
    limits,
  });
  const list = await (
    await SELF.fetch(
      root + "/mcp",
      json({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    )
  ).json();
  expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
    "ploplet_publish",
    "ploplet_extend",
    "ploplet_delete",
    "ploplet_status",
  ]);
  const { description } = list.result.tools[0];
  for (const part of [
    `npx -y ploplet@${cli.version} <folder>`,
    "/v1/publish",
    "sha256",
    "verify_url",
    "stays valid",
    String(limits.inline_bytes),
  ])
    expect(description).toContain(part);
  const api = await (await get("/openapi.json")).json();
  const { responses } = api.paths["/v1/publish"].post;
  expect(responses[200].description).toContain("verify_url");
  expect(responses[202].description).toContain("retry_key");
  const extend = api.paths["/v1/extend"].post;
  expect(extend.responses[200].description).toContain("max_expires_at");
  expect(extend.responses[409].description).toContain("max_lifetime");
  expect(Object.keys(api.paths)).toEqual([
    "/v1/publish",
    "/v1/extend",
    "/v1/delete",
    "/v1/claim",
    "/v1/export",
    "/{link}.json",
  ]);
  expect(api.paths["/{link}.json"].get.responses[401].description).toContain(
    "locked",
  );
});

test("the flows in the HTTP guide work as the guide describes them", async () => {
  const guide = await (await get("/http.md")).text();
  // One request, with the exact body from the guide.
  const [, address, body] = guide.match(
    /curl -sS (\S+) -H 'Content-Type: application\/json' -d '(.+)'\n/,
  )!;
  expect(address).toBe(root + "/v1/publish");
  const first = await (
    await SELF.fetch(address, json(JSON.parse(body)))
  ).json();
  expect(first.status).toBe("ready");
  expect(first.verify_url).toBe(first.url + ".json");
  // The guide: the default title is the entry file name.
  expect(first.title).toBe("index.html");
  const check = async (item: { verify_url: string }, files: object[]) =>
    expect(await (await SELF.fetch(item.verify_url)).json()).toMatchObject({
      files,
    });
  const hello = "<h1>Hello, world!</h1>";
  await check(first, [
    { path: "index.html", digest: await sha256(hello), size: 22 },
  ]);
  // An update, with the fields that the guide names.
  const second = await (
    await SELF.fetch(
      address,
      json({
        files: { "index.html": "New" },
        id: first.id,
        write_token: first.write_token,
        expected_version: 1,
        retry_key: crypto.randomUUID(),
      }),
    )
  ).json();
  expect(second).toMatchObject({ status: "ready", url: first.url, version: 2 });
  expect(second).not.toHaveProperty("write_token");
  await check(second, [
    { path: "index.html", digest: await sha256("New"), size: 3 },
  ]);
  // A large file, with the request shape from the guide and its three
  // requests.
  const [, shape] = guide.match(
    /1\. Send `POST \/v1\/publish` with `([^`]+)`\./,
  )!;
  const big = new Uint8Array(60000).fill(120);
  const key = crypto.randomUUID();
  const data = JSON.parse(
    shape
      .replaceAll("<path>", "index.html")
      .replaceAll("<hex digest>", await sha256(big))
      .replaceAll("<bytes>", String(big.length))
      .replaceAll("<random>", key),
  );
  expect(data.files).toEqual({
    "index.html": { sha256: await sha256(big), size: big.length },
  });
  const pending = await (await SELF.fetch(address, json(data))).json();
  expect(pending).toMatchObject({ status: "pending" });
  expect(pending).not.toHaveProperty("url");
  expect(pending.uploads).toHaveLength(1);
  // The answer never repeats a key that the client sent.
  expect(pending).not.toHaveProperty("retry_key");
  const put = await SELF.fetch(pending.uploads[0].url, {
    method: "PUT",
    body: big,
  });
  expect(put.status).toBe(200);
  const ready = await (await SELF.fetch(address, json(data))).json();
  expect(ready.status).toBe("ready");
  const listed = await (await SELF.fetch(ready.verify_url)).json();
  expect(listed.files).toEqual([
    {
      path: "index.html",
      digest: await sha256(big),
      size: big.length,
      url: listed.src + "?download=1",
    },
  ]);
  // The guide: `truncated` refers to the preview text, not to the stored files.
  expect(listed.truncated).toBe(true);
  expect(listed.untrusted_content.length).toBe(16384);
  // The guide: a file with bytes that the Plop already stores needs no upload.
  const same = await (
    await SELF.fetch(
      address,
      json({
        files: { ...data.files, "note.txt": "v2" },
        id: ready.id,
        write_token: ready.write_token,
        expected_version: 1,
        retry_key: crypto.randomUUID(),
      }),
    )
  ).json();
  expect(same).toMatchObject({ status: "ready", version: 2 });
});

test("the waitlist stores an address only after its owner confirms", async () => {
  await env.DB.prepare("DELETE FROM rate_buckets").run();
  const bad = await SELF.fetch(
    root + "/v1/waitlist",
    json({ email: "not-an-email", plan: "pro_annual" }),
  );
  expect(bad.status).toBe(400);
  // Without a mail key, the waitlist is closed.
  const off = await SELF.fetch(
    root + "/v1/waitlist",
    json({ email: "founder@example.com" }),
  );
  expect(off.status).toBe(503);
  const mail = {
    ...env,
    RESEND_API_KEY: "test",
    RESEND_FROM: "Ploplet <a@example.com>",
    RESEND_SEGMENT_ID: "segment",
  };
  const calls: { url: string; body: Record<string, string> }[] = [];
  let status = 200;
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response("{}", { status });
  });
  try {
    const count = () =>
      env.DB.prepare("SELECT COUNT(*) AS n FROM waitlist").first("n");
    const ask = (plan: string) =>
      waitlist(mail, "192.0.2.1", { email: "Founder@Example.com", plan });
    const asked = await ask("single_keep");
    expect(await asked.json()).toEqual({ ok: true, plan: "single_keep" });
    expect(await count()).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.to).toEqual(["founder@example.com"]);
    // The inbox shows the subject and the first line. Both name the plan.
    expect(calls[0].body.subject).toBe(
      "Confirm your email to reserve Ploplet Single Keep",
    );
    expect(calls[0].body.text.split("\n")[0]).toContain("Ploplet Single Keep");
    expect(calls[0].body).not.toHaveProperty("html");
    // The home page tells people to search for this subject.
    expect(await (await get("/", { Accept: "text/html" })).text()).toContain(
      "“Confirm your email to reserve”",
    );
    const token = calls[0].body.text.match(/\/waitlist#(\S+)/)![1];
    // The same address gets at most two messages a day, with one answer.
    for (let i = 0; i < 3; i++)
      expect((await ask("pro_annual")).status).toBe(200);
    expect(calls).toHaveLength(2);
    // A fetch of the page confirms nothing. Only its script does.
    expect((await SELF.fetch(root + "/waitlist")).status).toBe(200);
    expect(await count()).toBe(0);
    for (const wrong of [undefined, "", "a.b", "x" + token, "a." + "é".repeat(64)])
      expect((await confirm(mail, "192.0.2.1", { token: wrong })).status).toBe(
        400,
      );
    expect((await confirm(mail, "192.0.2.1", { token })).status).toBe(200);
    expect(
      await env.DB.prepare("SELECT email,plan FROM waitlist").first(),
    ).toEqual({ email: "founder@example.com", plan: "single_keep" });
    expect(calls[2].url).toContain("/audiences/segment/contacts");
    expect(calls[2].body).not.toHaveProperty("unsubscribed");
    // A token works for seven days.
    vi.useFakeTimers({ now: Date.now() + 6 * 86400000, toFake: ["Date"] });
    expect((await confirm(mail, "192.0.2.1", { token })).status).toBe(200);
    vi.useRealTimers();
    vi.useFakeTimers({ now: Date.now() + 8 * 86400000, toFake: ["Date"] });
    expect((await confirm(mail, "192.0.2.1", { token })).status).toBe(400);
    vi.useRealTimers();
    status = 403;
    // Failed sends do not consume the daily mail slot or produce a false 200.
    for (let i = 0; i < 3; i++) {
      const failed = await waitlist(mail, "192.0.2.2", { email: "b@example.com" });
      expect(failed.status).toBe(502);
    }
    status = 200;
    expect(
      (await waitlist(mail, "192.0.2.2", { email: "b@example.com" })).status,
    ).toBe(200);
    // Dot and +suffix variants share the same 2/day cap as the canonical address.
    const beforeVariants = calls.length;
    expect(
      (await waitlist(mail, "192.0.2.3", { email: "f.o.u.n.d.e.r+1@example.com" }))
        .status,
    ).toBe(200);
    expect(
      (await waitlist(mail, "192.0.2.3", { email: "founder+2@example.com" }))
        .status,
    ).toBe(200);
    expect(calls.length).toBe(beforeVariants);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test("Free plan copy CTA has data-copy and drop pages allow about: frames", async () => {
  const home = await (await get("/", { Accept: "text/html" })).text();
  expect(home).not.toContain('href="#">Copy agent prompt');
  expect(home).toMatch(/data-copy="[^"]+"[^>]*>Copy agent prompt/);

  for (const path of ["/markdown-viewer", "/csv-viewer"]) {
    const res = await get(path, { Accept: "text/html" });
    expect(res.headers.get("Content-Security-Policy")).toContain(
      "frame-src about:",
    );
  }
});

test("legal pages /terms and /privacy render and are linked from the footer and pricing", async () => {
  const home = await (await get("/", { Accept: "text/html" })).text();
  expect(home).toContain('href="/terms"');
  expect(home).toContain('href="/privacy"');
  expect(home).toContain('href="/terms#abuse"');

  const terms = await get("/terms", { Accept: "text/html" });
  expect(terms.status).toBe(200);
  const termsHtml = await terms.text();
  expect(termsHtml).toContain('id="abuse"');
  expect(termsHtml).toContain("abuse@ploplet.xyz");

  const privacy = await get("/privacy", { Accept: "text/html" });
  expect(privacy.status).toBe(200);
  const privacyHtml = await privacy.text();
  expect(privacyHtml).toContain("rate");
  expect(privacyHtml).toContain("waitlist");

  // OpenAPI and MCP initialize report the same package version as the server card.
  const openapi = await (await get("/openapi.json")).json();
  const card = await (await get("/.well-known/mcp/server-card.json")).json();
  const init = await (
    await SELF.fetch(
      root + "/mcp",
      json({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    )
  ).json();
  expect(openapi.info.version).toBe(card.version);
  expect(init.result.serverInfo.version).toBe(card.version);
});

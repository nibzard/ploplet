// ABOUTME: The shared theme of the Letware sites: the page around a body,
// ABOUTME: its style, its script and its content security policy.
// Product-neutral: never import product tables, routes or types here. Each
// product passes its own Brand.
import { markSeal } from "./seal";

export type Brand = {
  /** Full product name, for example "Ploplet". */
  name: string;
  /** Name without the family "let" suffix, for example "Plop". */
  stem: string;
  /** One-word job inside the family, for example "Publish". */
  verb: string;
  /** AA accent (>= 4.5:1 on the light canvas and with white text). */
  accent: string;
  /** The mark: kana keys for a seal, one list per column, right to left. */
  seal: string[][];
  /** Footer columns. Each has links as [label, address]. */
  links: { title: string; items: [string, string][] }[];
};

/** The Letware family, in build order. Shown in every footer. */
export const family = [
  { name: "Ploplet", verb: "Publish", accent: "#C8361B" },
  { name: "Plotlet", verb: "Own", accent: "#2E6A3E" },
  { name: "Passlet", verb: "Exchange", accent: "#3D4DB0" },
];

const escRe = /[&<>"']/;
export function escape(text: string) {
  if (!escRe.test(text)) return text;
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** The product seal. The page shell serves the same seal as the favicon. */
export const mark = (brand: Brand) => markSeal(brand.seal, "");

/** Wordmark. The shared "let" suffix is the family signature. */
export const wordmark = (brand: Brand) =>
  `<span class="wordmark">${escape(brand.stem)}<span>let</span></span>`;

const copyIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/></svg>`;

/** A code block with a copy button. Wraps long commands. */
export const code = (text: string, label: string) =>
  `<div class="code"><p class="code-label">${escape(label)}</p><pre>${escape(text)}</pre><button class="pill primary" data-copy="${escape(text)}" aria-live="polite">${copyIcon}<span>Copy prompt</span></button></div>`;

const themeIcon = `<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.75a6.25 6.25 0 0 1 0 12.5z" fill="currentColor"/></svg>`;

/** Cycles Dark, Light and System. Hidden until the script wires it. */
export const themePicker = `<button id="theme" type="button" aria-label="Color theme: Dark" hidden>${themeIcon}<span>Theme: Dark</span></button>`;

// Dark is the default. "System" follows the device setting.
const themeScript = `{
  const root=document.documentElement;
  const order=['dark','light','system'];
  const names={dark:'Dark',light:'Light',system:'System'};
  const syncColor=()=>{
    const t=root.dataset.theme||'dark';
    const light=t==='light'||(t==='system'&&matchMedia('(prefers-color-scheme:light)').matches);
    const meta=document.querySelector('meta[name="theme-color"]');
    if(meta)meta.content=light?'#FBF8F1':'#0E0D0C';
  };
  try {
    const saved=localStorage.getItem('letware.theme');
    if(saved==='light'||saved==='system')root.dataset.theme=saved;
  } catch {}
  syncColor();
  document.addEventListener('DOMContentLoaded',()=>{
    const picker=document.getElementById('theme');
    if(!picker)return;
    const label=picker.querySelector('span');
    const show=()=>{
      const name=names[root.dataset.theme||'dark'];
      label.textContent='Theme: '+name;
      picker.setAttribute('aria-label','Color theme: '+name);
      syncColor();
    };
    show();
    picker.hidden=false;
    picker.addEventListener('click',()=>{
      const next=order[(order.indexOf(root.dataset.theme||'dark')+1)%order.length];
      if(next==='dark')delete root.dataset.theme;else root.dataset.theme=next;
      try { localStorage.setItem('letware.theme',next); } catch {}
      show();
    });
  });
}`;

/** Theme tokens. Shared by full pages and the standalone viewer. */
const palette = (accent: string) => `
@font-face{font-family:"Newsreader Display";src:url(/assets/newsreader-display.woff2) format("woff2");font-weight:400 500;font-display:swap}
:root{color-scheme:dark;
--bg:light-dark(#F4EFE6,#0E0D0C);--card:light-dark(#FBF8F2,#161514);--soft:light-dark(#EAE3D7,#1D1B19);
--ink:light-dark(#0E0D0C,#F4EFE6);--muted:light-dark(#5F5A52,#A6A097);--line:light-dark(#DAD2C4,#2A2724);
--accent:light-dark(${accent},color-mix(in oklab,${accent} 62%,white));--on-accent:#fff;
--seal:${accent};--seal-ink:#F4EFE6;--live:light-dark(#1F7A4D,#6FD3A0);
--glass:light-dark(rgb(255 255 255/.62),rgb(38 41 44/.55));--glass-edge:light-dark(rgb(255 255 255/.9),rgb(255 255 255/.13));
--glass-shadow:light-dark(0 18px 50px rgb(80 60 30/.16),0 24px 60px rgb(0 0 0/.5));
--sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;
--serif:"Newsreader Display","Iowan Old Style","Times New Roman",serif;
--mono:ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=system]{color-scheme:light dark}
`;

const css = `
*{box-sizing:border-box}
html{background:var(--bg);color:var(--ink);font:17px/1.6 var(--sans);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;overflow-x:hidden}
.wrap{width:min(1200px,100% - 48px);margin-inline:auto}
a{color:var(--accent);text-underline-offset:3px;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:6px}
img{display:block;max-width:100%;height:auto}
.glass{background:var(--glass);border:1px solid var(--glass-edge);box-shadow:inset 0 1px 0 var(--glass-edge),var(--glass-shadow);-webkit-backdrop-filter:blur(20px) saturate(1.5);backdrop-filter:blur(20px) saturate(1.5)}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-block:22px}
.brand{display:inline-flex;align-items:center;gap:12px;min-height:44px;color:var(--ink);text-decoration:none}
.mark{width:auto;height:34px;flex:none;transform:rotate(-4deg)}
.wordmark{font:650 21px/1 var(--sans);letter-spacing:-.03em}
.wordmark span{color:var(--muted);font-weight:500}
.nav{display:flex;align-items:center;gap:2px;padding:3px;border-radius:999px;font-size:15px}
.nav a{min-height:44px;display:inline-flex;align-items:center;gap:6px;padding-inline:16px;border-radius:999px;color:var(--ink);text-decoration:none}
.nav a:hover{background:var(--soft)}
.nav i{width:1px;height:20px;background:var(--line)}
#theme{display:inline-grid;place-items:center;width:44px;height:44px;padding:0;border:0;background:none;color:var(--ink);cursor:pointer;border-radius:999px}
#theme[hidden]{display:none}
#theme:hover{background:var(--soft)}
#theme span,.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
main{flex:1}
h1,h2{font-family:var(--serif);font-weight:400;letter-spacing:-.035em;line-height:.98;margin:0;text-wrap:balance}
h1{font-size:clamp(52px,7.4vw,108px)}
h2{font-size:clamp(42px,5vw,68px)}
h3{font-size:19px;font-weight:620;letter-spacing:-.01em;line-height:1.25;margin:0}
p{margin:0;text-wrap:pretty}
.lede{margin-top:32px;max-width:34em;color:var(--muted);font-size:clamp(18px,1.6vw,21px);line-height:1.5}
.muted{color:var(--muted)}
.small{font-size:14px}
.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.btn,button{font:inherit;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:44px;padding:0 20px;border-radius:999px;border:1px solid transparent;cursor:pointer;text-decoration:none;transition:background .15s,border-color .15s,color .15s,transform .15s}
.primary{background:var(--ink);color:var(--bg)}
.primary:hover{background:color-mix(in oklab,var(--ink) 86%,var(--bg))}
.primary:active{transform:scale(.97)}
.secondary{background:none;color:var(--ink);border-color:var(--line)}
.secondary:hover{border-color:var(--muted)}
.code{display:grid;grid-template-columns:1fr auto;align-items:center;gap:6px 32px;padding:22px 26px;border:1px solid var(--line);border-radius:24px;background:var(--card)}
.code-label{grid-column:1/-1;font-weight:620;font-size:15px}
pre{margin:0;font:clamp(13px,1.15vw,16px)/1.6 var(--mono);text-wrap:pretty;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)}
.code button{min-height:54px;padding-inline:26px;font-size:17px;min-width:178px}
.meta{margin-top:16px;font-size:15px;color:var(--muted)}
code{font:.88em var(--mono);background:var(--soft);border-radius:5px;padding:1px 6px}
.addr{font:15px/1.4 var(--mono);color:var(--ink);overflow-wrap:anywhere}
.status{display:flex;align-items:center;gap:8px;font:14px/1.4 var(--mono);color:var(--muted)}
.dot{width:8px;height:8px;border-radius:50%;flex:none}
.status .dot{background:var(--live);box-shadow:0 0 0 4px color-mix(in oklab,var(--live) 22%,transparent)}
.namecard{position:relative;display:grid;gap:12px;padding:24px 28px;border-radius:24px}
.foot{margin-top:120px;padding-block:32px 40px;border-top:1px solid var(--line);display:flex;align-items:center;gap:12px 28px;flex-wrap:wrap;font-size:15px;color:var(--muted)}
.foot-links{flex-basis:100%;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:32px 24px;padding-bottom:40px;margin-bottom:12px;border-bottom:1px solid var(--line)}
.foot-links h2{font:620 15px/1.4 var(--sans);letter-spacing:0;color:var(--ink)}
.foot-links ul{list-style:none;margin:8px 0 0;padding:0}
.foot-links a{display:inline-flex;align-items:center;min-height:44px;color:var(--muted);text-decoration:none}
.foot-links a:hover{color:var(--ink);text-decoration:underline}
.foot .brand{min-height:0}
.foot .mark{height:28px}
.family{display:flex;gap:6px 26px;flex-wrap:wrap;margin-left:auto}
.family span{display:inline-flex;align-items:center;gap:8px;color:var(--ink)}
.family b{font-weight:620}
@keyframes stamp{0%{opacity:0;transform:rotate(-7deg) scale(1.35)}60%{opacity:1;transform:rotate(-7deg) scale(.96)}100%{opacity:1;transform:rotate(-7deg) scale(1)}}
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@media (max-width:720px){.wrap{width:calc(100% - 32px)}.top{padding-block:10px}.mark{height:30px}.wordmark{font-size:19px}.nav{font-size:14px}.nav a{padding-inline:12px}.code{grid-template-columns:1fr;gap:8px;padding:16px 16px 14px;border-radius:20px}.code-label{font-size:14px}pre{font-size:12.5px;line-height:1.55}.code button{width:100%;min-height:48px;font-size:16px;margin-top:4px}.foot{margin-top:88px}.foot-links{grid-template-columns:repeat(2,minmax(0,1fr))}.family{margin-left:0}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}
`;

// Wires every [data-copy] button. Shared by all products.
const copyScript = `
for(const control of document.querySelectorAll('[data-copy]')){
  const label=control.querySelector('span')||control;
  const original=label.textContent;
  let timer;
  control.addEventListener('click',async()=>{
    try{
      await navigator.clipboard.writeText(control.dataset.copy);
      label.textContent=control.dataset.done||'Copied';
    }catch{label.textContent='Copy failed'}
    clearTimeout(timer);
    timer=setTimeout(()=>label.textContent=original,1800);
  });
}
`;

/**
 * WebMCP: `webTool(name, about, execute)` gives a tool of the page to an
 * agent in the browser. The draft specification has `window.toolManager`.
 * Chrome has `document.modelContext` and takes the same entries in one flat
 * object. In a browser without either, or if it refuses, the page works as
 * before. The browser hides the message of a thrown error from the agent,
 * so a failed call returns it as `error`.
 */
export const webTools = `
async function webTool(name,about,run){
  const execute=async input=>{try{return await run(input)}catch(error){return{error:error.message}}};
  try{
    if(window.toolManager)await window.toolManager.registerTool({name,naturalLanguageProperties:about,execute});
    else await document.modelContext?.registerTool?.({name,...about,execute});
  }catch(error){console.warn('WebMCP: '+name,error)}
}
`;

export type PageOptions = {
  status?: number;
  socialTitle?: string;
  socialImage?: string;
  canonical?: string;
  standaloneStyle?: string;
  /** The page as Markdown. The skill is the default, because the home page
   * returns the skill to a request for Markdown. */
  alternate?: string;
  /** Extra meta tags for the head, by name. */
  meta?: Record<string, string>;
  /** Page-specific CSS, added after the shared CSS. */
  style?: string;
  /** Document title. The product name is appended. */
  title?: string;
  /** Text for search results and link previews. */
  description?: string;
  body: string;
  /** Right side of the top bar. */
  nav?: string;
  /** Allowed iframe origin, or "" for none. */
  frames?: string;
  /** Extra origins for fetch and WebSocket. */
  connect?: string;
  /** Extra response headers (e.g. Link discovery headers). */
  headers?: Record<string, string>;
  script?: string;
  /** Address of a script file from this site. */
  module?: string;
};

export function page(brand: Brand, options: PageOptions) {
  const {
    title,
    body,
    nav = "",
    frames = "",
    connect = "",
    script = "",
  } = options;
  const nonce = crypto.randomUUID();
  // Search engines and agents read the description from the usual tag.
  // Link previews read the Open Graph tag. A page can name its own text,
  // because its content can differ from the text of a usual viewer.
  const description =
    options.description ??
    (options.socialTitle
      ? "Open this shared file in your browser. Anyone with the full link can read it."
      : "Share a file from your agent with a single link.");
  // A meta element sets the policy of the document again. It repeats the
  // policy that the page sets as a header, so that the two agree.
  const referrer = options.headers?.["Referrer-Policy"] ?? "no-referrer";
  const family_ = family
    .map(
      (p) =>
        `<span${p.name === brand.name ? ' aria-current="true"' : ""}><i class="dot" style="background:${p.accent}"></i><b>${p.name}</b> ${p.verb}</span>`,
    )
    .join("");
  const header = `<header class="wrap top"><a class="brand" href="/" aria-label="${escape(brand.name)} home">${mark(brand)}${wordmark(brand)}</a><nav class="nav glass">${nav ? nav + "<i></i>" : ""}${themePicker}</nav></header>`;
  const links = brand.links
    .map(
      ({ title, items }) =>
        `<div><h2>${escape(title)}</h2><ul>${items.map(([label, href]) => `<li><a href="${escape(href)}">${escape(label)}</a></li>`).join("")}</ul></div>`,
    )
    .join("");
  const footer = `<footer class="wrap foot"><nav class="foot-links" aria-label="Footer">${links}</nav><a class="brand" href="/" aria-label="${escape(brand.name)} home"><img class="mark" src="/mark.svg" alt="" width="26" height="36">${wordmark(brand)}</a><span>${escape(brand.name)} is part of Letware.</span><span class="family">${family_}</span></footer>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title ? `${title} · ${brand.name}` : brand.name)}</title>
<meta name="referrer" content="${escape(referrer)}">
<meta property="og:title" content="${escape(options.socialTitle ?? title ?? "Ploplet · One file. One live link.")}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Ploplet">
<meta name="description" content="${escape(description)}"><meta property="og:description" content="${escape(description)}">
${options.canonical ? `<link rel="canonical" href="${escape(options.canonical)}"><meta property="og:url" content="${escape(options.canonical)}">` : ""}
${options.socialImage ? `<meta property="og:image" content="${escape(options.socialImage)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${escape(options.socialImage)}">` : `<meta name="twitter:card" content="summary">`}
${Object.entries(options.meta ?? {})
  .map(([k, v]) => `<meta name="${escape(k)}" content="${escape(v)}">`)
  .join("")}
<meta name="theme-color" content="#0E0D0C">
<script nonce="${nonce}">${themeScript}</script><link rel="icon" href="/mark.svg" type="image/svg+xml">
<link rel="preload" href="/assets/newsreader-display.woff2" as="font" type="font/woff2" crossorigin>
<link rel="alternate" type="text/markdown" href="${escape(options.alternate ?? "/SKILL.md")}"><style>${palette(brand.accent)}${options.standaloneStyle ?? css + (options.style ?? "")}</style></head>
<body>${options.standaloneStyle ? body : header + "<main>" + body + "</main>" + footer}
<script nonce="${nonce}">${copyScript}${script}</script>${options.module ? `<script nonce="${nonce}" type="module" src="${escape(options.module)}"></script>` : ""}</body></html>`;
  return new Response(html, {
    status: options.status,
    headers: {
      "Content-Type": "text/html;charset=UTF-8",
      "Cache-Control": "no-store",
      Vary: "Accept, Sec-Fetch-Dest",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: 'self'; font-src 'self'; frame-src ${frames || "'none'"}; connect-src 'self' ${connect}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
      ...options.headers,
    },
  });
}

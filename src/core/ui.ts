// Letware shared theme. Product-neutral: never import product tables,
// routes or types here. Each product passes its own Brand.

export type Brand = {
  /** Full product name, for example "Ploplet". */
  name: string;
  /** Name without the family "let" suffix, for example "Plop". */
  stem: string;
  /** One-word job inside the family, for example "Publish". */
  verb: string;
  /** AA accent (>= 4.5:1 on --bg, --card and --soft with white text). */
  accent: string;
  /** Inner SVG markup on a 24 x 24 grid, drawn in currentColor. */
  glyph: string;
};

/** The Letware family, in build order. Shown in every footer. */
export const family = [
  { name: "Ploplet", verb: "Publish", accent: "#B93A14" },
  { name: "Plotlet", verb: "Own", accent: "#2E6A3E" },
  { name: "Passlet", verb: "Exchange", accent: "#3D4DB0" },
];

export function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Accent tile with the product glyph. Same shape for every product. */
export const mark = (brand: Brand, size = 28) =>
  `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="7" fill="${brand.accent}"/><g fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" color="#fff">${brand.glyph}</g></svg>`;

/** Wordmark. The shared "let" suffix is the family signature. */
export const wordmark = (brand: Brand) =>
  `<span class="wordmark">${escape(brand.stem)}<span>let</span></span>`;

/** A code block with a copy button. Wraps long commands. */
export const code = (text: string, label: string) =>
  `<div class="code"><pre>${escape(text)}</pre><div class="code-bar"><span>${escape(label)}</span><button class="primary" data-copy="${escape(text)}" aria-live="polite">Copy prompt</button></div></div>`;

const favicon = (brand: Brand) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${mark(brand).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</svg>`,
  );

const themeIcon = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.75a6.25 6.25 0 0 1 0 12.5z" fill="currentColor"/></svg>`;

/** Cycles System, Light and Dark. Hidden until the script wires it. */
export const themePicker = `<button id="theme" type="button" aria-label="Color theme: System" hidden>${themeIcon}<span>Theme: System</span></button>`;

const themeScript = `{
  const root=document.documentElement;
  const order=['system','light','dark'];
  const names={system:'System',light:'Light',dark:'Dark'};
  try {
    const saved=localStorage.getItem('letware.theme');
    if(saved==='light'||saved==='dark')root.dataset.theme=saved;
  } catch {}
  document.addEventListener('DOMContentLoaded',()=>{
    const picker=document.getElementById('theme');
    if(!picker)return;
    const label=picker.querySelector('span');
    const show=()=>{
      const name=names[root.dataset.theme||'system'];
      label.textContent='Theme: '+name;
      picker.setAttribute('aria-label','Color theme: '+name);
    };
    show();
    picker.hidden=false;
    picker.addEventListener('click',()=>{
      const next=order[(order.indexOf(root.dataset.theme||'system')+1)%order.length];
      if(next==='system')delete root.dataset.theme;else root.dataset.theme=next;
      try { localStorage.setItem('letware.theme',next); } catch {}
      show();
    });
  });
}`;

/** Theme tokens. Shared by full pages and the standalone viewer. */
const palette = (accent: string) => `
:root{color-scheme:light dark;
--bg:light-dark(#fff,#111112);--card:light-dark(#fff,#161618);--soft:light-dark(#f5f5f4,#1c1c1f);
--ink:light-dark(#1c1c1c,#ececec);--muted:light-dark(#6e6e6e,#9b9b9b);--line:light-dark(#e7e7e5,#29292c);
--accent:light-dark(${accent},color-mix(in oklab,${accent} 68%,white));--on-accent:light-dark(#fff,#111112);
--sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;
--mono:ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
`;

const css = `
*{box-sizing:border-box}
html{background:var(--bg);color:var(--ink);font:16px/1.65 var(--sans);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
body{margin:0;min-height:100vh;display:flex;flex-direction:column}
.wrap{width:min(640px,100% - 40px);margin-inline:auto}
a{color:var(--accent);text-underline-offset:3px;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-block:20px}
.brand{display:inline-flex;align-items:center;gap:9px;min-height:44px;color:var(--ink);text-decoration:none}
.wordmark{font:600 17px/1 var(--sans);letter-spacing:-.01em}
.wordmark span{color:var(--muted);font-weight:400}
.nav{display:flex;align-items:center;gap:4px;font-size:14px}
.nav a{min-height:44px;display:inline-flex;align-items:center;padding-inline:10px;color:var(--muted);text-decoration:none}
.nav a:hover{color:var(--ink)}
#theme{display:inline-grid;place-items:center;width:44px;height:44px;padding:0;border:0;background:none;color:var(--muted);cursor:pointer;border-radius:8px}
#theme[hidden]{display:none}
#theme:hover{color:var(--ink);background:var(--soft)}
#theme span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
main{flex:1;padding-block:clamp(40px,9vh,96px) 0}
h1,h2,h3{font-weight:600;letter-spacing:-.015em;line-height:1.25;margin:0;text-wrap:balance}
h1{font-size:clamp(26px,4.2vw,32px)}
h2{font-size:15px;letter-spacing:0;margin:56px 0 12px}
p{margin:0;text-wrap:pretty}
.lede{margin-top:14px;color:var(--muted);font-size:17px}
.muted{color:var(--muted)}
.small{font-size:14px}
.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.btn,button{font:inherit;font-weight:500;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 14px;border-radius:8px;border:1px solid transparent;cursor:pointer;text-decoration:none;transition:background .15s,border-color .15s,color .15s}
.primary{background:var(--ink);color:var(--bg)}
.primary:hover{background:color-mix(in oklab,var(--ink) 85%,var(--bg))}
.secondary{background:none;color:var(--ink);border-color:var(--line)}
.secondary:hover{border-color:var(--muted)}
.code{margin-top:32px;border:1px solid var(--line);border-radius:10px;background:var(--soft)}
pre{margin:0;padding:18px 20px 6px;font:14px/1.7 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)}
.code-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 8px 8px 20px;font-size:13px;color:var(--muted)}
.code-bar button{font-size:14px;min-height:36px;min-width:112px}
.meta{margin-top:12px;font-size:14px;color:var(--muted)}
code{font:.88em var(--mono);background:var(--soft);border-radius:4px;padding:1px 5px}
.list{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
.list a{display:flex;align-items:baseline;gap:16px;min-height:48px;padding:12px 0;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}
.list a:hover b{color:var(--accent)}
.list b{font-weight:500;transition:color .15s}
.list span{margin-left:auto;font-size:14px;color:var(--muted)}
.list i{font-style:normal;color:var(--muted)}
.steps{margin:0;padding-left:1.3em;color:var(--ink)}
.steps li{padding-left:4px;margin-block:6px}
.steps li::marker{color:var(--muted);font-variant-numeric:tabular-nums}
.faq{margin:0}
.faq dt{font-weight:500;margin-top:20px}
.faq dt:first-child{margin-top:0}
.faq dd{margin:4px 0 0;color:var(--muted)}
.foot{margin-top:96px;padding-block:24px 32px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:8px 24px;flex-wrap:wrap;font-size:13px;color:var(--muted)}
.family{display:flex;gap:4px 16px;flex-wrap:wrap}
.family span{display:inline-flex;align-items:center;gap:6px}
.family [aria-current]{color:var(--ink)}
.dot{width:7px;height:7px;border-radius:50%;flex:none}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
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

export type PageOptions = {
  status?: number;
  socialTitle?: string;
  standaloneStyle?: string;
  /** Document title. The product name is appended. */
  title?: string;
  body: string;
  /** Right side of the top bar. */
  nav?: string;
  /** Allowed iframe origin, or "" for none. */
  frames?: string;
  /** Extra origins for fetch and WebSocket. */
  connect?: string;
  script?: string;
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
  const family_ = family
    .map(
      (p) =>
        `<span${p.name === brand.name ? ' aria-current="true"' : ""}><i class="dot" style="background:${p.accent}"></i>${p.name} · ${p.verb}</span>`,
    )
    .join("");
  const header = `<header class="wrap top"><a class="brand" href="/" aria-label="${escape(brand.name)} home">${mark(brand, 22)}${wordmark(brand)}</a><nav class="nav">${nav}${themePicker}</nav></header>`;
  const footer = `<footer class="wrap foot"><span>${escape(brand.name)} is part of Letware.</span><span class="family">${family_}</span></footer>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title ? `${title} · ${brand.name}` : brand.name)}</title>
<meta name="referrer" content="no-referrer">
<meta property="og:title" content="${escape(options.socialTitle ?? title ?? "Ploplet · One file. One live link.")}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Ploplet">
<meta property="og:description" content="${options.socialTitle ? "Open this shared file in your browser. Anyone with the full link can read it." : "Share a file from your agent with a single link."}">
<meta name="twitter:card" content="summary">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#111112">
<script nonce="${nonce}">${themeScript}</script><link rel="icon" href="${favicon(brand)}">
<link rel="alternate" type="text/markdown" href="/SKILL.md"><style>${palette(brand.accent)}${options.standaloneStyle ?? css}</style></head>
<body>${options.standaloneStyle ? body : header + "<main>" + body + "</main>" + footer}
<script nonce="${nonce}">${copyScript}${script}</script></body></html>`;
  return new Response(html, {
    status: options.status,
    headers: {
      "Content-Type": "text/html;charset=UTF-8",
      "Cache-Control": "no-store",
      Vary: "Accept, Sec-Fetch-Dest",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; frame-src ${frames || "'none'"}; connect-src 'self' ${connect}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
    },
  });
}

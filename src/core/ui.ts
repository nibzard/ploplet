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

/** Serif wordmark. The shared "let" suffix is the family signature. */
export const wordmark = (brand: Brand) =>
  `<span class="wordmark">${escape(brand.stem)}<span>let</span></span>`;

/** A code block with a copy button. Wraps long commands. */
export const code = (text: string, label: string) =>
  `<div class="code"><div class="code-bar"><span>${escape(label)}</span><button class="primary" data-copy="${escape(text)}" aria-live="polite">Copy prompt</button></div><pre>${escape(text)}</pre></div>`;

const favicon = (brand: Brand) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${mark(brand).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</svg>`,
  );

const css = (accent: string) => `
:root{--bg:#FBFBF9;--card:#FFFFFF;--soft:#F4F1E9;--ink:#181715;--muted:#6B675F;--line:#E6E2D8;
--accent:${accent};--accent-soft:color-mix(in srgb,var(--accent) 9%,var(--card));
--serif:"Iowan Old Style","Charter","Source Serif Pro",Georgia,ui-serif,serif;
--sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",sans-serif;
--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
--r:14px;--shadow:0 1px 2px rgb(24 23 21/.04),0 8px 24px -12px rgb(24 23 21/.12)}
*{box-sizing:border-box}
html{background:var(--bg);color:var(--ink);font:17px/1.55 var(--sans);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
body{margin:0;min-height:100vh;display:flex;flex-direction:column}
.wrap{width:min(1120px,100% - 40px);margin-inline:auto}
a{color:var(--accent);text-underline-offset:3px;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:6px}
.top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-block:18px}
.brand{display:inline-flex;align-items:center;gap:10px;min-height:44px;color:var(--ink);text-decoration:none}
.wordmark{font:600 24px/1 var(--serif);letter-spacing:-.02em}
.wordmark span{color:var(--muted);font-weight:400}
.nav{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.nav a{min-height:44px;display:inline-flex;align-items:center;padding-inline:12px;color:var(--ink);text-decoration:none;border-radius:10px}
.nav a:hover{background:var(--soft)}
main{flex:1}
h1,h2,h3{font-family:var(--serif);font-weight:500;letter-spacing:-.025em;line-height:1.08;margin:0;text-wrap:balance}
h1 em,h2 em{font-style:italic;color:var(--accent)}
p{margin:0;text-wrap:pretty}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:14px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:999px;padding:4px 12px 4px 8px}
.eyebrow b{font-weight:600;color:var(--accent)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--accent);flex:none}
.lede{font-size:clamp(18px,2vw,21px);color:var(--muted);max-width:36em}
.muted{color:var(--muted)}
.small{font-size:14px}
.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.btn,button{font:inherit;font-weight:550;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;border-radius:11px;border:1px solid transparent;cursor:pointer;text-decoration:none;transition:background .15s,border-color .15s,transform .15s}
.btn:active,button:active{transform:translateY(1px)}
.primary{background:var(--accent);color:#fff}
.primary:hover{background:color-mix(in srgb,var(--accent) 86%,#000)}
.secondary{background:var(--card);color:var(--ink);border-color:var(--line)}
.secondary:hover{border-color:color-mix(in srgb,var(--line) 50%,var(--muted))}
.ghost{display:inline-flex;align-items:center;text-decoration:none;background:transparent;color:var(--muted);min-height:36px;padding:0 10px;font-size:14px}
.ghost:hover{background:var(--soft);color:var(--ink)}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow)}
.code{background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);overflow:hidden}
.code-bar{display:flex;align-items:center;justify-content:space-between;padding:4px 6px 4px 16px;border-bottom:1px solid var(--line);background:var(--soft);font-size:13px;color:var(--muted)}
pre{margin:0;padding:18px 20px;font:14px/1.65 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)}
iframe{display:block;width:100%;height:max(420px,calc(100vh - 320px));border:0;background:var(--card)}
iframe[hidden]{display:none}
code{font:.88em var(--mono);background:var(--soft);border:1px solid var(--line);border-radius:6px;padding:1px 6px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}
.step{padding:22px}
.step b{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:8px;background:var(--accent-soft);color:var(--accent);font:600 14px var(--sans);margin-bottom:14px}
.step h3{font-size:22px;margin-bottom:6px}
.pill{display:inline-flex;align-items:center;gap:8px;min-height:32px;padding:0 12px;border-radius:999px;background:var(--soft);border:1px solid var(--line);font-size:14px;color:var(--muted)}
.pill[data-live] .dot{animation:pulse 2s ease-out infinite}
.pill:not([data-live]) .dot{background:var(--muted)}
.hero{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:48px;align-items:center;padding-block:clamp(32px,7vh,88px) 64px}
@media (max-width:920px){.hero{grid-template-columns:1fr}}
.scene{display:block;color:inherit;text-decoration:none;position:relative;height:470px}
.sample-link,.sample span{color:var(--accent);font:600 14px var(--sans)}
.sample-link{margin:auto 0 18px;text-align:center}
.scene:hover .sample-link{text-decoration:underline}
.sample{padding:24px;text-decoration:none;color:inherit}
.sample:hover{border-color:var(--accent)}
.sample h3{margin-top:12px;font-size:25px}
.code-bar button{flex:none;padding-inline:12px;min-width:114px}
@media(max-width:380px){.code-bar{padding-left:10px;gap:6px}.nav a{font-size:14px;padding:0}}
.term{position:absolute;left:0;top:24px;width:min(100%,440px);background:#1F1D1A;color:#E9E5DA;border-radius:16px;box-shadow:0 24px 50px -24px rgb(24 23 21/.45);font:14px/1.8 var(--mono);padding-bottom:18px}
.term-bar{display:flex;gap:7px;padding:14px 16px 10px}.term-bar i{width:11px;height:11px;border-radius:50%;background:#3A3732}
.term p{padding-inline:22px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.term .dim{color:#8E887C}.term .ok{color:#A5CFA4}.term .hl,.addr{overflow-wrap:anywhere}.term .hl{color:color-mix(in srgb,var(--accent) 45%,#fff)}
.type{display:inline-block;vertical-align:bottom;max-width:24ch;overflow:hidden;white-space:nowrap;animation:type 1.1s steps(22) .3s backwards}
.later{animation:rise .35s ease-out 1.4s backwards}.later-2{animation-delay:1.8s}
.phone{position:absolute;right:0;bottom:0;width:236px;height:400px;border-radius:36px;background:#fff;border:1px solid var(--line);box-shadow:0 40px 70px -30px rgb(24 23 21/.35);padding:10px;animation:plop .7s cubic-bezier(.3,1.4,.5,1) 2.1s backwards}
.screen{height:100%;border-radius:28px;background:var(--bg);border:1px solid var(--line);overflow:hidden;padding:14px 14px 0;display:flex;flex-direction:column;gap:12px}
.addr{font-size:11px;color:var(--muted);background:var(--soft);border-radius:999px;padding:4px 10px;text-align:center}
.screen h4{font:500 22px/1.1 var(--serif);letter-spacing:-.02em;margin:4px 0 0}
.ln{height:7px;border-radius:4px;background:var(--line)}
.bars{display:flex;align-items:flex-end;gap:7px;height:96px;padding:10px;background:#fff;border:1px solid var(--line);border-radius:12px}
.bars i{flex:1;border-radius:4px 4px 2px 2px;background:var(--accent);transform-origin:bottom;animation:grow .6s cubic-bezier(.2,.7,.2,1) backwards}
.bars i:nth-child(odd){background:color-mix(in srgb,var(--accent) 35%,#fff)}
@keyframes type{from{max-width:0}}
@keyframes grow{from{transform:scaleY(0)}}
@keyframes plop{0%{opacity:0;transform:translateY(-36px) scale(.97)}70%{opacity:1;transform:translateY(5px)}}
@media (max-width:520px){.scene{height:480px}.term{top:0}.phone{width:200px;height:370px}}
.foot{border-top:1px solid var(--line);margin-top:72px;padding-block:24px;display:flex;justify-content:space-between;gap:12px 24px;flex-wrap:wrap;font-size:14px;color:var(--muted)}
.family{display:flex;gap:6px 18px;flex-wrap:wrap}
.family span{display:inline-flex;align-items:center;gap:7px}
.family [aria-current]{color:var(--ink);font-weight:550}
.rise{animation:rise .5s cubic-bezier(.2,.7,.2,1)}
.rise-2{animation-duration:.7s}
@keyframes rise{from{opacity:0;transform:translateY(10px)}}
@keyframes pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 45%,transparent)}100%{box-shadow:0 0 0 7px transparent}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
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
  const header = `<header class="wrap top"><a class="brand" href="/" aria-label="${escape(brand.name)} home">${mark(brand)}${wordmark(brand)}</a><nav class="nav">${nav}</nav></header>`;
  const footer = `<footer class="wrap foot"><span>${escape(brand.name)} is part of Letware.</span><span class="family">${family_}</span></footer>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title ? `${title} · ${brand.name}` : brand.name)}</title>
<meta name="referrer" content="no-referrer">
<meta property="og:title" content="${escape(options.socialTitle ?? title ?? "Ploplet · One file. One live link.")}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Ploplet">
<meta property="og:description" content="${options.socialTitle ? "Open this shared file in your browser. Anyone with the full link can read it." : "Share a file from your agent with a single link."}">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="#FBFBF9"><link rel="icon" href="${favicon(brand)}">
<link rel="alternate" type="text/markdown" href="/SKILL.md"><style>${options.standaloneStyle ?? css(brand.accent)}</style></head>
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

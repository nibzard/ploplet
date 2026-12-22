import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import { brand } from "../brand";
import { linkSeal, markSeal } from "./seal";
import { escape } from "./ui";

type Assets = {
  fonts: Uint8Array[];
  mascotDataUri: string;
};

let wasmReady: Promise<void> | undefined;
let cachedAssets: Assets | undefined;

function ensureWasm() {
  return (wasmReady ??= initWasm(resvgWasm));
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function loadAssets(fetcher: Fetcher, origin: string): Promise<Assets> {
  if (cachedAssets) return cachedAssets;
  const [serifRes, sansRes, mascotRes] = await Promise.all([
    fetcher.fetch(new URL("/assets/og-newsreader.ttf", origin)),
    fetcher.fetch(new URL("/assets/og-sans.ttf", origin)),
    fetcher.fetch(new URL("/assets/og-mascot.png", origin)),
  ]);
  if (!serifRes.ok || !sansRes.ok || !mascotRes.ok) {
    throw new Error("Missing OG rendering assets.");
  }
  const [serifBuf, sansBuf, mascotBuf] = await Promise.all([
    serifRes.arrayBuffer(),
    sansRes.arrayBuffer(),
    mascotRes.arrayBuffer(),
  ]);
  cachedAssets = {
    fonts: [new Uint8Array(serifBuf), new Uint8Array(sansBuf)],
    mascotDataUri:
      "data:image/png;base64," + toBase64(new Uint8Array(mascotBuf)),
  };
  return cachedAssets;
}

/** Wraps a title into at most `maxLines` lines of roughly `maxChars` chars. */
function wrapTitle(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return ["An unlisted Plop"];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      if (lines.length === maxLines) {
        lines[maxLines - 1] = truncate(lines[maxLines - 1], maxChars);
        return lines;
      }
    }
    current = word.length > maxChars ? truncate(word, maxChars) : word;
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function truncate(text: string, max: number) {
  return text.length > max - 1 ? text.slice(0, max - 1).trimEnd() + "…" : text + "…";
}

/** Strips CSS var() and heavy turbulence filter so resvg renders seals cleanly. */
function staticSeal(svg: string, x: number, y: number, w: number, h: number) {
  if (!svg) return "";
  return svg
    .replace(/<defs>[\s\S]*?<\/defs>/, "")
    .replace(' filter="url(#ink)"', "")
    .replaceAll("var(--seal,#C8361B)", brand.accent)
    .replaceAll("var(--seal-ink,#F4EFE6)", "#F4EFE6")
    .replace(
      /^<svg /,
      `<svg x="${x}" y="${y}" width="${w}" height="${h}" `,
    );
}

export type OgCardOptions = {
  /** Headline shown on the card. */
  title: string;
  /** Short uppercase eyebrow label (e.g. "UNLISTED PLOP"). */
  eyebrow: string;
  /** Footer address line (e.g. "ploplet.xyz/slug"). */
  address: string;
  /** Optional Plop slug used to stamp its unique kana seal. */
  slug?: string;
};

/** Renders a 1200x630 PNG Open Graph card with the mascot, seal, and title. */
export async function renderOgPng(
  fetcher: Fetcher,
  origin: string,
  options: OgCardOptions,
): Promise<Uint8Array> {
  const [, assets] = await Promise.all([
    ensureWasm(),
    loadAssets(fetcher, origin),
  ]);
  const long = options.title.length > 36;
  const fontSize = long ? 56 : 68;
  const lineHeight = long ? 68 : 80;
  const lines = wrapTitle(options.title, long ? 22 : 18, 3);
  // Vertically center the headline block inside the left column.
  const blockHeight = lines.length * lineHeight;
  const startY = Math.round(310 - blockHeight / 2 + fontSize * 0.72);
  const titleSvg = lines
    .map(
      (line, i) =>
        `<text x="96" y="${startY + i * lineHeight}" font-family="Newsreader" font-size="${fontSize}" fill="#F4EFE6" letter-spacing="-1.2">${escape(line)}</text>`,
    )
    .join("");

  const brandMark = staticSeal(markSeal(brand.seal, ""), 96, 86, 34, 46);
  const plopSeal = options.slug
    ? `<g transform="rotate(-7 1048 158)">${staticSeal(linkSeal(options.slug), 988, 92, 120, 120)}</g>`
    : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#0E0D0C"/>
  <rect x="40" y="40" width="1120" height="550" rx="32" fill="#161514" stroke="#2A2724" stroke-width="2"/>
  ${brandMark}
  <text x="146" y="118" font-family="Liberation Sans" font-size="26" font-weight="400" fill="#F4EFE6">Plop<tspan fill="#A6A097">let</tspan></text>
  <circle cx="262" cy="110" r="5.5" fill="#6FD3A0"/>
  <text x="278" y="116" font-family="Liberation Sans" font-size="16" fill="#A6A097" letter-spacing="1.8">${escape(options.eyebrow)}</text>
  ${titleSvg}
  <line x1="96" y1="496" x2="720" y2="496" stroke="#2A2724" stroke-width="1.5"/>
  <text x="96" y="536" font-family="Liberation Sans" font-size="22" fill="#A6A097">${escape(options.address)}</text>
  <image href="${assets.mascotDataUri}" x="756" y="196" width="368" height="368"/>
  ${plopSeal}
</svg>`;

  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 1200 },
    font: {
      fontBuffers: assets.fonts,
      loadSystemFonts: false,
      defaultFontFamily: "Liberation Sans",
    },
  });
  return resvg.render().asPng();
}

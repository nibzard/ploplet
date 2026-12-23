import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import { brand } from "../brand";
import { linkSeal, markSeal } from "./seal";
import { escape } from "./ui";

type FontMetrics = {
  unitsPerEm: number;
  advances: Uint16Array;
  cmap: Map<number, number>;
  fallbackAdvance: number;
};

type Assets = {
  fonts: Uint8Array[];
  serif: FontMetrics;
  sans: FontMetrics;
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

/** Parses TrueType `head`, `hhea`, `hmtx`, and format-4 `cmap` for exact width measurement. */
function parseTtfMetrics(bytes: Uint8Array): FontMetrics {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = dv.getUint16(4);
  const tables = new Map<string, number>();
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = String.fromCharCode(
      bytes[off],
      bytes[off + 1],
      bytes[off + 2],
      bytes[off + 3],
    );
    tables.set(tag, dv.getUint32(off + 8));
  }
  const head = tables.get("head")!;
  const hhea = tables.get("hhea")!;
  const hmtx = tables.get("hmtx")!;
  const cmap = tables.get("cmap")!;

  const unitsPerEm = dv.getUint16(head + 18);
  const numHMetrics = dv.getUint16(hhea + 34);
  const advances = new Uint16Array(numHMetrics);
  for (let i = 0; i < numHMetrics; i++) {
    advances[i] = dv.getUint16(hmtx + i * 4);
  }

  const map = new Map<number, number>();
  const numSubtables = dv.getUint16(cmap + 2);
  let subOffset = -1;
  for (let i = 0; i < numSubtables; i++) {
    const p = cmap + 4 + i * 8;
    const platform = dv.getUint16(p);
    const encoding = dv.getUint16(p + 2);
    const rel = dv.getUint32(p + 4);
    if (
      dv.getUint16(cmap + rel) === 4 &&
      ((platform === 3 && encoding === 1) || (platform === 0 && encoding === 3))
    ) {
      subOffset = cmap + rel;
      if (platform === 3) break;
    }
  }
  if (subOffset >= 0) {
    const segCount = dv.getUint16(subOffset + 6) / 2;
    const endCodes = subOffset + 14;
    const startCodes = endCodes + segCount * 2 + 2;
    const idDeltas = startCodes + segCount * 2;
    const idRangeOffsets = idDeltas + segCount * 2;
    for (let i = 0; i < segCount; i++) {
      const end = dv.getUint16(endCodes + i * 2);
      const start = dv.getUint16(startCodes + i * 2);
      if (start === 0xffff && end === 0xffff) break;
      const delta = dv.getInt16(idDeltas + i * 2);
      const rangeOff = dv.getUint16(idRangeOffsets + i * 2);
      for (let cp = start; cp <= end; cp++) {
        let gid = 0;
        if (rangeOff === 0) {
          gid = (cp + delta) & 0xffff;
        } else {
          const addr = idRangeOffsets + i * 2 + rangeOff + (cp - start) * 2;
          const v = dv.getUint16(addr);
          if (v !== 0) gid = (v + delta) & 0xffff;
        }
        if (gid !== 0) map.set(cp, gid);
      }
    }
  }
  const spaceGid = map.get(0x6e) ?? 0; // 'n' as reasonable fallback width
  const fallbackAdvance =
    advances[Math.min(spaceGid, advances.length - 1)] ||
    Math.round(unitsPerEm * 0.55);
  return { unitsPerEm, advances, cmap: map, fallbackAdvance };
}

function measureText(
  text: string,
  fontSize: number,
  letterSpacing: number,
  primary: FontMetrics,
  secondary?: FontMetrics,
): number {
  let width = 0;
  let count = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const gid = primary.cmap.get(cp);
    if (gid !== undefined) {
      const adv = primary.advances[Math.min(gid, primary.advances.length - 1)];
      width += (adv / primary.unitsPerEm) * fontSize;
    } else if (secondary && secondary.cmap.has(cp)) {
      const sgid = secondary.cmap.get(cp)!;
      const adv =
        secondary.advances[Math.min(sgid, secondary.advances.length - 1)];
      width += (adv / secondary.unitsPerEm) * fontSize;
    } else {
      // Wide estimate for emoji / CJK / unmapped non-Latin glyphs.
      const wide = cp > 0x2000 ? 1.0 : 0.62;
      width += fontSize * wide;
    }
    count++;
  }
  return width + Math.max(0, count - 1) * letterSpacing;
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
  const serifBytes = new Uint8Array(serifBuf);
  const sansBytes = new Uint8Array(sansBuf);
  cachedAssets = {
    fonts: [serifBytes, sansBytes],
    serif: parseTtfMetrics(serifBytes),
    sans: parseTtfMetrics(sansBytes),
    mascotDataUri:
      "data:image/png;base64," + toBase64(new Uint8Array(mascotBuf)),
  };
  return cachedAssets;
}

type Tier = {
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  maxLines: number;
};

const TIERS: Tier[] = [
  { fontSize: 96, lineHeight: 101, letterSpacing: -2.4, maxLines: 3 },
  { fontSize: 80, lineHeight: 85, letterSpacing: -1.8, maxLines: 4 },
  { fontSize: 64, lineHeight: 69, letterSpacing: -1.2, maxLines: 4 },
];

/** Splits any single token wider than `maxWidth` into fitting character chunks. */
function splitLongTokens(
  words: string[],
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const out: string[] = [];
  for (const word of words) {
    if (measure(word) <= maxWidth) {
      out.push(word);
      continue;
    }
    let chunk = "";
    for (const ch of word) {
      if (chunk && measure(chunk + ch) > maxWidth) {
        out.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    if (chunk) out.push(chunk);
  }
  return out;
}

/**
 * Balances `tokens` into at most `maxLines` lines within `maxWidth` by
 * minimizing raggedness (sum of squared slack). Returns null if they cannot fit.
 */
function balanceLines(
  tokens: string[],
  maxWidth: number,
  maxLines: number,
  measure: (s: string) => number,
): string[] | null {
  const n = tokens.length;
  // Precompute line text & width for every valid range [i, j).
  const width: number[][] = Array.from({ length: n }, () =>
    new Array<number>(n + 1).fill(-1),
  );
  for (let i = 0; i < n; i++) {
    let line = "";
    for (let j = i + 1; j <= n; j++) {
      line = line ? `${line} ${tokens[j - 1]}` : tokens[j - 1];
      const w = measure(line);
      if (w > maxWidth) break;
      width[i][j] = w;
    }
  }

  // dp[k][i] = min raggedness to place tokens[i..n) into exactly k lines.
  const dp: number[][] = Array.from({ length: maxLines + 1 }, () =>
    new Array<number>(n + 1).fill(Infinity),
  );
  const next: number[][] = Array.from({ length: maxLines + 1 }, () =>
    new Array<number>(n + 1).fill(-1),
  );
  dp[0][n] = 0;

  for (let k = 1; k <= maxLines; k++) {
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j <= n; j++) {
        const w = width[i][j];
        if (w < 0) break;
        const rest = dp[k - 1][j];
        if (!Number.isFinite(rest)) continue;
        // Penalize raggedness and slightly penalize a very short lone last word.
        const slack = maxWidth - w;
        const orphan =
          k === 1 && j - i === 1 && n > 1 && w < maxWidth * 0.42
            ? maxWidth * maxWidth * 0.25
            : 0;
        const cost = slack * slack + orphan + rest;
        if (cost < dp[k][i]) {
          dp[k][i] = cost;
          next[k][i] = j;
        }
      }
    }
  }

  // Prefer the fewest lines that fit, so short titles stay compact and punchy.
  let bestK = -1;
  for (let k = 1; k <= maxLines; k++) {
    if (Number.isFinite(dp[k][0])) {
      bestK = k;
      break;
    }
  }
  if (bestK < 0) return null;

  const lines: string[] = [];
  let idx = 0;
  for (let k = bestK; k >= 1; k--) {
    const j = next[k][idx];
    lines.push(tokens.slice(idx, j).join(" "));
    idx = j;
  }
  return lines;
}

/** Truncates `tokens` at a word boundary with "…" so they fit `maxLines` at `maxWidth`. */
function truncateToFit(
  tokens: string[],
  maxWidth: number,
  maxLines: number,
  measure: (s: string) => number,
): string[] {
  // Trim trailing punctuation before adding ellipsis.
  const clean = (s: string) => s.replace(/[\s,.;:!?—–-]+$/, "");
  for (let end = tokens.length - 1; end >= 1; end--) {
    const candidate = tokens.slice(0, end);
    candidate[end - 1] = clean(candidate[end - 1]) + "…";
    if (measure(candidate[end - 1]) > maxWidth) continue;
    const fitted = balanceLines(candidate, maxWidth, maxLines, measure);
    if (fitted) return fitted;
  }
  // Single overlong token fallback: slice characters until "…" fits.
  let s = tokens[0];
  while (s.length > 1 && measure(s + "…") > maxWidth) s = s.slice(0, -1);
  return [s + "…"];
}

function layoutTitle(
  text: string,
  maxWidth: number,
  serif: FontMetrics,
  sans: FontMetrics,
): { tier: Tier; lines: string[] } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return { tier: TIERS[0], lines: ["An unlisted Plop"] };
  }
  for (const tier of TIERS) {
    const measure = (s: string) =>
      measureText(s, tier.fontSize, tier.letterSpacing, serif, sans);
    const tokens = splitLongTokens(words, maxWidth, measure);
    const fitted = balanceLines(tokens, maxWidth, tier.maxLines, measure);
    if (fitted) return { tier, lines: fitted };
  }
  const tier = TIERS[TIERS.length - 1];
  const measure = (s: string) =>
    measureText(s, tier.fontSize, tier.letterSpacing, serif, sans);
  const tokens = splitLongTokens(words, maxWidth, measure);
  return {
    tier,
    lines: truncateToFit(tokens, maxWidth, tier.maxLines, measure),
  };
}

/** Strips CSS var() and heavy turbulence filter so resvg renders seals cleanly. */
function staticSeal(svg: string, x: number, y: number, w: number, h: number) {
  if (!svg) return "";
  return svg
    .replace(/<defs>[\s\S]*?<\/defs>/, "")
    .replace(' filter="url(#ink)"', "")
    .replaceAll("var(--seal,#C8361B)", brand.accent)
    .replaceAll("var(--seal-ink,#F4EFE6)", "#F4EFE6")
    .replace(/^<svg /, `<svg x="${x}" y="${y}" width="${w}" height="${h}" `);
}

export type OgCardOptions = {
  /** Headline shown on the card. */
  title: string;
  /** Footer address line (e.g. "ploplet.xyz/slug"). */
  address: string;
  /** Optional Plop slug used to stamp its unique kana seal. */
  slug?: string;
};

/** Renders a 1200x630 PNG Open Graph card with the mascot, hero stamp, and title. */
export async function renderOgPng(
  fetcher: Fetcher,
  origin: string,
  options: OgCardOptions,
): Promise<Uint8Array> {
  const [, assets] = await Promise.all([
    ensureWasm(),
    loadAssets(fetcher, origin),
  ]);

  const margin = 64;
  const colWidth = 620;
  const { tier, lines } = layoutTitle(
    options.title,
    colWidth,
    assets.serif,
    assets.sans,
  );

  // Anchor the title block in the upper-center between the header (y=112)
  // and the URL (y=530) so short titles stay grounded instead of adrift.
  const blockHeight = (lines.length - 1) * tier.lineHeight + tier.fontSize;
  const zoneTop = 148;
  const zoneBottom = 496;
  const topY = Math.round(
    zoneTop + Math.max(0, (zoneBottom - zoneTop - blockHeight) * 0.38),
  );
  const firstBaseline = topY + Math.round(tier.fontSize * 0.8);

  const titleSvg = lines
    .map(
      (line, i) =>
        `<text x="${margin}" y="${firstBaseline + i * tier.lineHeight}" font-family="Newsreader, 'Liberation Sans', sans-serif" font-size="${tier.fontSize}" fill="#0E0D0C" letter-spacing="${tier.letterSpacing}">${escape(line)}</text>`,
    )
    .join("");

  // Single-line URL at 28px+ (scales down only if unusually long).
  const urlMaxWidth = options.slug ? 660 : 680;
  let urlSize = 30;
  while (
    urlSize > 22 &&
    measureText(options.address, urlSize, -0.3, assets.sans) > urlMaxWidth
  ) {
    urlSize -= 1;
  }
  const slash = options.address.indexOf("/");
  const addressSvg =
    slash >= 0
      ? `<tspan fill="#7A7369">${escape(options.address.slice(0, slash + 1))}</tspan><tspan fill="${brand.accent}">${escape(options.address.slice(slash + 1))}</tspan>`
      : `<tspan fill="${brand.accent}">${escape(options.address)}</tspan>`;

  const brandMark = staticSeal(markSeal(brand.seal, ""), margin, 52, 34, 46);

  // Hero kana stamp (232x232) sits unobstructed right beneath the stamper
  // base as a fresh vermilion imprint on the warm washi surface.
  const rightVisual = options.slug
    ? `<image href="${assets.mascotDataUri}" x="818" y="24" width="318" height="318"/>
  <g transform="rotate(-5 974 472)">${staticSeal(linkSeal(options.slug), 858, 356, 232, 232)}</g>`
    : `<image href="${assets.mascotDataUri}" x="756" y="124" width="380" height="380"/>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#F4EFE6"/>
  ${brandMark}
  <text x="${margin + 48}" y="86" font-family="'Liberation Sans', sans-serif" font-size="30" font-weight="400" fill="#0E0D0C" letter-spacing="-0.4">Plop<tspan fill="#6E685F">let</tspan></text>
  ${titleSvg}
  ${rightVisual}
  <text x="${margin}" y="566" font-family="'Liberation Sans', sans-serif" font-size="${urlSize}" fill="#6E685F" letter-spacing="-0.3">${addressSvg}</text>
</svg>`;

  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 1200 },
    font: {
      fontBuffers: assets.fonts,
      loadSystemFonts: false,
      defaultFontFamily: "Liberation Sans",
    },
  });
  // Both objects live in WebAssembly memory, which the garbage collector
  // does not measure. Without free(), renders fill the memory of the Worker.
  try {
    const image = resvg.render();
    try {
      return image.asPng();
    } finally {
      image.free();
    }
  } finally {
    resvg.free();
  }
}

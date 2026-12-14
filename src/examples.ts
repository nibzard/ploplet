import type { Env } from "./index";
import { viewer } from "./handlers/viewer";
import { serve } from "./core/preview";
import { missing } from "./core/ax";
import { brand } from "./brand";

const samples = [
  {
    key: "rayuka",
    label: "Report",
    title: "Weekly churn report",
    entry: "report.html",
    text: `<!doctype html><meta name="viewport" content="width=device-width"><style>
body{background:#fbfbf9;color:#241e19;font:17px/1.6 system-ui;margin:9vh auto;max-width:680px;padding:0 24px}h1,strong{font:normal clamp(36px,6vw,58px) Georgia;display:block;margin:20px 0}strong,small{color:#b93a14}figure{display:flex;align-items:end;gap:3%;height:220px;border-bottom:1px solid #ccc;margin:2em 0}div{flex:1;background:#edb9a2;text-align:center;border-radius:6px 6px 0 0;font-size:14px;padding-top:8px}div:last-child{background:#b93a14;color:white}</style>
<small>RETENTION &nbsp; / &nbsp; SAMPLE DATA</small><h1>Weekly churn report</h1>
<strong>4.6%</strong>46 of 1,000 customers cancelled this week, up from 33 last week.
<figure>${[1.9, 3.1, 2.4, 4, 3.3, 4.6].map((n) => `<div style="height:${n * 20}%">${n}%</div>`).join("")}</figure>
Churn over the last six weeks, oldest to newest. This week had the highest rate. Check cancellation reasons before changing the renewal offer.`,
  },
  {
    key: "kinato",
    label: "Document",
    title: "A day on Hvar",
    entry: "hvar.md",
    text: `# A day on Hvar

A slow walk from the waterfront to the hills and back.

## Morning · The harbour

Start with coffee by the fishing boats. Follow the waterfront east to the Franciscan monastery.

## Afternoon · The old town

Pick up bread, cheese and figs for lunch. Walk through the shaded lanes north of the square.

## Sunset · The fortress

Take the steps up to the fortress. Look south over the red roofs toward the Pakleni Islands. Bring water and leave enough daylight for the walk down.`,
  },
  {
    key: "miyuma",
    label: "Interactive table",
    title: "Island stays",
    entry: "stays.csv",
    text: "Island,Rooms,Nights,Sample price per night (EUR)\nHvar,2,4,140\nVis,1,3,95\nBrač,3,5,170\nKorčula,2,2,120\nMljet,1,4,85",
  },
];

export const gallery = samples
  .map(
    (s) =>
      `<a class="card sample" href="/examples/${s.key}"><span>${s.label} ↗</span><h3>${s.title}</h3></a>`,
  )
  .join("");

export function examplePage(req: Request, env: Env) {
  const u = new URL(req.url);
  const preview = u.origin === env.PREVIEW_ORIGIN;
  const sample = samples.find(
    (s) =>
      u.pathname === "/examples/" + s.key + (preview ? "/" + s.entry : "") ||
      (!preview && u.pathname === "/examples/" + s.key + ".md"),
  );
  if (!sample) return missing();
  const { key, title, entry, text } = sample;
  const path = "/examples/" + key;
  const base = env.PREVIEW_ORIGIN + path + "/";
  const bytes = new TextEncoder().encode(text);
  if (preview) {
    if (u.searchParams.get("download") === "1")
      return new Response(bytes, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": "attachment; filename=" + entry,
        },
      });
    return serve(
      bytes.buffer as ArrayBuffer,
      entry,
      base,
      env.APP_ORIGIN,
      req.headers.get("Sec-Fetch-Dest"),
      brand.accent,
    );
  }
  if (
    u.pathname.endsWith(".md") ||
    req.headers.get("Accept")?.includes("text/markdown")
  )
    return new Response(text, {
      headers: { "Content-Type": "text/plain;charset=utf-8" },
    });
  return viewer(env, {
    title,
    path,
    src: base + entry,
    entry,
    version: 1,
    expires: 0,
    assets: [{ path: entry, size: bytes.length, digest: "" }],
  });
}

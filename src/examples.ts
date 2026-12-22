import { linkSeal } from "./core/seal";
import { escape } from "./core/ui";

// The home page examples are regular Plops on ploplet.xyz. Their files
// live in examples/<key>/. `npm run keep` set their expiry to 2100-01-01.
// To change one, see docs/operations.md. Each card shows a screenshot from
// public/assets/example-<n>.webp and the seal of its link.
const samples = [
  {
    slug: "taaza-suheyo-yusepa-tituho",
    label: "Interactive primer",
    title: "Systems thinking: a visual primer",
  },
  {
    slug: "pehanu-rimire-humimu-nirama",
    label: "Report with charts and video",
    title: "Qwen4 with a loop adapter: a benchmark",
  },
  {
    slug: "bugabo-yuhuso-gubuhe-rekaze",
    label: "Model and report, two pages",
    title: "Agent sandbox market size, 2026–2030",
  },
];

export const exampleLink = "https://ploplet.xyz/" + samples[0].slug;

export const gallery = samples
  .map(
    (s, i) =>
      `<li><a class="card glass" href="https://ploplet.xyz/${s.slug}"><img src="/assets/example-${i + 1}.webp" alt="" width="800" height="500" loading="lazy"><span class="kind">${escape(s.label)}</span><h3>${escape(s.title)}</h3><span class="card-foot"><span class="addr">ploplet.xyz/${s.slug}</span>${linkSeal(s.slug)}</span></a></li>`,
  )
  .join("");

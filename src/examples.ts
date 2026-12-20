// The home page examples are regular Plops on ploplet.xyz. Their files
// live in examples/<key>/. `npm run keep` set their expiry to 2100-01-01.
// To change one, see docs/operations.md.
const samples = [
  {
    link: "https://ploplet.xyz/taaza-suheyo-yusepa-tituho",
    label: "Interactive primer",
    title: "Systems thinking: a visual primer",
  },
  {
    link: "https://ploplet.xyz/pehanu-rimire-humimu-nirama",
    label: "Report with charts and video",
    title: "Qwen4 with a loop adapter: a benchmark",
  },
  {
    link: "https://ploplet.xyz/bugabo-yuhuso-gubuhe-rekaze",
    label: "Model and report, two pages",
    title: "Agent sandbox market size, 2026–2030",
  },
];

export const exampleLink = samples[0].link;

export const gallery = samples
  .map(
    (s) =>
      `<li><a href="${s.link}"><b>${s.title}</b><span>${s.label}</span><i aria-hidden="true">↗</i></a></li>`,
  )
  .join("");

// ABOUTME: The public pages for one use case each, for example HTML to link.
// ABOUTME: Holds their text, and the hero and question blocks of the home page.
import cli from "../cli/package.json";
import { gallery } from "./examples";
import { limits } from "./core/ax";
import { linkSeal } from "./core/seal";
import { code, escape } from "./core/ui";

export type Faq = [question: string, answer: string][];

type Landing = {
  /** Document title. The product name follows it. */
  title: string;
  description: string;
  h1: string;
  lede: string;
  /** What the agent publishes. It completes "Publish … with Ploplet." */
  what: string;
  steps: [title: string, text: string][];
  /** The file or folder in the example command. */
  file: string;
  facts: [title: string, text: string][];
  examples?: boolean;
  faq: Faq;
};

const size = `${limits.version_bytes / 1048576} MiB`;
const share: [string, string] = [
  "Share the link",
  `Open it on your phone or send it to anyone. It works for ${limits.hours} hours.`,
];
const selfContained =
  "Scripts, fonts and data from other sites do not load. Ask your agent to put the styles, scripts and images in the files.";

export const landings: Record<string, Landing> = {
  "/html-to-link": {
    title: "HTML to link: share an HTML file from your agent",
    description:
      "Turn an HTML file into a link that opens in any browser. Your AI agent uploads the file and sends you the URL. Free, with no account.",
    h1: "Turn an HTML file into a link.",
    lede: "Your agent made an HTML report, chart or page. Ask it to publish the file, and get a URL that opens on any device.",
    what: "this HTML file",
    steps: [
      ["Paste the prompt", "Paste it into the agent that has your HTML file."],
      [
        "Agent uploads",
        "The agent uploads the HTML with its images, styles and scripts, then checks the stored copy.",
      ],
      share,
    ],
    file: "./report.html",
    facts: [
      [
        "One file or a folder",
        `Publish one HTML file, or a folder with an index.html. The limit is ${limits.files} files and ${size}.`,
      ],
      [
        "Scripts run",
        "Charts, filters and tabs work. The page runs in a sandbox, apart from the rest of Ploplet.",
      ],
      ["Keep it self-contained", selfContained],
      [
        "Same link, new version",
        "Ask the agent to publish again with the same link. Open pages show the update.",
      ],
    ],
    examples: true,
    faq: [
      [
        "How do I turn an HTML file into a URL?",
        "Give the prompt on this page to an AI agent that can read the file. The agent uploads it and returns the URL. If you have Node.js, you can run the command on this page yourself.",
      ],
      [
        "Why not send the HTML file as an attachment?",
        "Many phones and mail apps do not open an HTML attachment as a page. Images and styles in separate files also get lost. A link opens the full page in the browser.",
      ],
      [
        "Can the HTML file use a CDN or an API?",
        `No. ${selfContained}`,
      ],
    ],
  },
  "/pdf-to-link": {
    title: "PDF to link: share a PDF from your agent",
    description:
      "Turn a PDF into a link that opens in the browser. Your AI agent uploads the PDF and sends you the link. Free, with no account.",
    h1: "Turn a PDF into a link.",
    lede: "Your agent made a PDF, or has one to send. Ask it to publish the file, and get a link that opens in the browser.",
    what: "this PDF",
    steps: [
      ["Paste the prompt", "Paste it into the agent that has your PDF."],
      [
        "Agent uploads",
        "The agent uploads the PDF and checks the stored copy.",
      ],
      share,
    ],
    file: "./report.pdf",
    facts: [
      [
        "Opens in the browser",
        "The reader sees the pages at once. They need no app and no account.",
      ],
      [
        "Up to " + size,
        "The limit covers all the files of one link. Ask your agent to compress a larger PDF.",
      ],
      [
        "Unlisted, not secret",
        "Anyone with the full link can read the PDF. Do not publish a document with secrets.",
      ],
      [
        "Same link, new version",
        "Did you find a mistake? Publish the corrected PDF to the same link.",
      ],
    ],
    faq: [
      [
        "How do I create a link to a PDF?",
        "Give the prompt on this page to an AI agent that can read the PDF. The agent uploads it and returns a link. If you have Node.js, you can run the command on this page yourself.",
      ],
      [
        "Can I put more than one PDF behind a link?",
        "Give each PDF its own link. If the files belong together, ask your agent to publish a folder with an index.html page that links to each PDF.",
      ],
      [
        "Can I protect the PDF with a password?",
        "Not today. Password protection is planned for Pro. Until then, anyone with the link can read the file.",
      ],
    ],
  },
  "/share-claude-artifact": {
    title: "Share a Claude artifact with a link",
    description:
      "Publish a Claude artifact as a file with its own link. Works from Claude Code with any login, and from other AI agents. Free, with no account.",
    h1: "Share a Claude artifact with a link.",
    lede: "Claude made a page, a report or a chart. Publish the file itself from any agent, and send a link that opens in any browser.",
    what: "the artifact you just made",
    steps: [
      [
        "Paste the prompt",
        "Paste it into Claude Code, or into another agent that has the artifact file.",
      ],
      [
        "Claude uploads",
        "Claude uploads the files of the artifact and checks the stored copy.",
      ],
      share,
    ],
    file: "./artifact.html",
    facts: [
      [
        "Claude can share too",
        "Claude has its own Share button, and most of its public links also open without an account. Use it when you want comments, editors or live data.",
      ],
      [
        "Any agent, any login",
        "Codex, Cursor or Gemini CLI can publish the same way. So can Claude Code with an API key or a cloud provider, which cannot publish an artifact.",
      ],
      [
        "HTML, Markdown and more",
        "HTML, Markdown, images, CSV and PDF files open as they are. Ask Claude to build a React artifact into plain HTML first.",
      ],
      ["Keep it self-contained", selfContained],
    ],
    examples: true,
    faq: [
      [
        "How do I share an artifact from the Claude app?",
        "Save the artifact as a file on your computer. Then give the file and the prompt on this page to an agent that can run commands, or run the command on this page yourself.",
      ],
      [
        "Does the reader need a Claude account?",
        "No. A Ploplet link opens in a normal browser, with no login. Most public links from Claude do too.",
      ],
      [
        "Can another AI agent read the artifact?",
        "Yes. Paste the link into ChatGPT, Codex, Gemini or another agent. Ploplet gives the agent the text as Markdown.",
      ],
      [
        "Is Ploplet part of Claude?",
        "No. Ploplet is an independent, open source service. Claude is a product of Anthropic.",
      ],
    ],
  },
  "/agent-sites": {
    title: "Agent sites: host a site your AI agent built",
    description:
      "Instant hosting for sites that AI agents build. Your agent publishes a folder of HTML and sends you a live link. Free, with no account.",
    h1: "Put your agent’s site online.",
    lede: "Your agent built a small site, a prototype or a demo. It can publish the whole folder and send you a live link.",
    what: "the site you just built",
    steps: [
      ["Paste the prompt", "Paste it into the agent that built the site."],
      [
        "Agent uploads",
        "The agent uploads the folder and checks each stored file. It needs no hosting account and no API key.",
      ],
      share,
    ],
    file: "./site",
    facts: [
      [
        "Sites with many pages",
        `Links between the pages of the folder work. The limit is ${limits.files} files and ${size}.`,
      ],
      [
        "Static files only",
        "HTML, CSS, JavaScript and media work. Server code, databases and calls to an API do not.",
      ],
      ["Keep it self-contained", selfContained],
      [
        "Made for short lives",
        `A free site stays online for ${limits.hours} hours. Your agent can extend it, up to ${limits.max_days} days. Permanent sites are planned for Pro.`,
      ],
    ],
    examples: true,
    faq: [
      [
        "Can an AI agent host a website without an account?",
        "Yes. The agent sends the files to Ploplet and gets a link back. It can use the command line, plain HTTP or the Model Context Protocol (MCP).",
      ],
      [
        "Is this good for a temporary website?",
        "Yes. A prototype, a client preview or a demo goes offline without any work from you.",
      ],
      [
        "Can I run the agent itself on Ploplet?",
        "No. Ploplet hosts the files that an agent makes. It does not run agents.",
      ],
      [
        "Where do I host a public website for years?",
        "Use a static host, for example GitHub Pages, Cloudflare Pages or Netlify. Ploplet asks search engines not to read its links, so a site here gets no search traffic.",
      ],
    ],
  },
};

const command = (page: Landing) => `npx -y ploplet@${cli.version} ${page.file}`;

// The hero shows what a reader gets: a link, its status and its seal. The
// link is the benchmark example, which stays online until 2100, so the card
// shows no expiry.
const heroLink = "pehanu-rimire-humimu-nirama";

export const hero = (h1: string, lede: string, prompt: string) => `
<section class="wrap hero">
  <div class="hero-copy">
    <h1>${escape(h1)}</h1>
    <p class="lede">${escape(lede)}</p>
  </div>
  <figure class="stage" aria-hidden="true">
    <div class="namecard glass">
      <img class="stage-plop" src="/assets/plop-stamp.webp" alt="" width="720" height="720" fetchpriority="high">
      <span class="status"><i class="dot"></i>v1 · live · verified</span>
      <span class="addr"><span class="muted">ploplet.xyz/</span>${heroLink}</span>
      ${linkSeal(heroLink, "seal stamped")}
    </div>
  </figure>
  <div class="prompt">
    ${code(prompt, "Paste this into your agent")}
    <p class="meta">No account · Unlisted · ${limits.hours} hours. Anyone with the full link can read the files.</p>
  </div>
</section>`;

/** The steps, each with its Plop drawing. */
export const stepList = (steps: string[][]) =>
  `<ol class="steps">${steps
    .map(
      ([art, title, text], i) =>
        `<li><img src="/assets/plop-${art}.webp" alt="" width="480" height="480" loading="lazy"><h3><span>0${i + 1}</span>${escape(title)}</h3><p>${escape(text)}</p></li>`,
    )
    .join("")}</ol>`;

export const faqList = (faq: Faq) =>
  `<div class="faq">${faq
    .map(
      ([q, a]) =>
        `<details><summary>${escape(q)}</summary><p>${escape(a)}</p></details>`,
    )
    .join("")}</div>`;

/** The same questions as structured data for search engines. */
export const faqData = (url: string, faq: Faq) => ({
  "@type": "FAQPage",
  "@id": `${url}#faq`,
  mainEntity: faq.map(([name, text]) => ({
    "@type": "Question",
    name,
    acceptedAnswer: { "@type": "Answer", text },
  })),
});

export const jsonLd = (...graph: object[]) =>
  `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@graph": graph,
  }).replaceAll("<", "\\u003c")}</script>`;

export const landingBody = (page: Landing, url: string, prompt: string) => `
${hero(page.h1, page.lede, prompt)}
<section class="wrap block">
  <h2>How it works</h2>
  ${stepList(page.steps.map((step, i) => [["paste", "upload", "live"][i], ...step]))}
  <div class="own">${code(command(page), "Or run the command yourself, with Node.js 22.13 or later", "Copy command")}</div>
</section>
<section class="wrap block">
  <h2>Good to know</h2>
  <dl class="facts">${page.facts
    .map(([title, text]) => `<div><dt>${escape(title)}</dt><dd>${escape(text)}</dd></div>`)
    .join("")}</dl>
</section>
${page.examples ? `<section class="wrap block"><h2>Made by agents</h2><ul class="cards">${gallery}</ul></section>` : ""}
<section class="wrap block questions">
  <h2>Questions</h2>
  ${faqList(page.faq)}
  ${jsonLd(faqData(url, page.faq))}
</section>`;

export const landingStyle = `
.steps{grid-template-columns:repeat(3,minmax(0,1fr))}
.own{margin-top:48px}
.facts{margin:40px 0 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 48px}
.facts div{padding:24px 0;border-top:1px solid var(--line)}
.facts dt{font-size:19px;font-weight:620}
.facts dd{margin:8px 0 0;color:var(--muted)}
@media (max-width:960px){.steps,.facts{grid-template-columns:1fr}}
`;

/** The page as Markdown, for agents and for the document search. */
export const landingText = (page: Landing, prompt: string) => `# ${page.h1}

${page.lede}

Prompt for an agent: ${prompt}

Command: \`${command(page)}\`

## Good to know

${page.facts.map(([title, text]) => `- ${title}: ${text}`).join("\n")}

${page.faq.map(([q, a]) => `## ${q}\n\n${a}\n`).join("\n")}`;

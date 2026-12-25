// ABOUTME: The public pages for one use case each, for example HTML to link.
// ABOUTME: Holds their text, and the hero and question blocks of the home page.
import { gallery } from "./examples";
import { limits } from "./core/ax";
import { brand } from "./brand";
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
  /** One more task, as numbered steps. */
  guide?: { title: string; steps: string[] };
  facts: [title: string, text: string][];
  examples?: boolean;
  /** The page opens a file of this kind in the browser. */
  drop?: string;
  faq: Faq;
};

const size = `${limits.version_bytes / 1048576} MiB`;
const share: [string, string] = [
  "Open the link",
  `Your agent sends you a link. Open it on any device, or send it to anyone. It works for ${limits.hours} hours.`,
];
const selfContained =
  "Scripts, fonts and data from other sites do not load. Ask your agent to put the styles, scripts and images in the files.";
const sameLink: [string, string] = [
  "Same link, new version",
  "Ask your agent for a change. It publishes to the same link, and open pages show the update.",
];

// Each page is about a file that an agent made and an agent shares. Do not
// tell a reader to upload a file or to run the command: the command works
// without an agent, but each such upload costs money and is not the purpose.
// The two viewers are the exception. They open a file in the browser at no
// cost, and offer a link only for a small .md or .csv file.
export const landings: Record<string, Landing> = {
  "/html-to-link": {
    title: "HTML to link: share the HTML your agent made",
    description:
      "Your AI agent made an HTML file. Ask it for a link, and open the page in any browser. Works with Claude Code, Codex, Cursor and other agents.",
    h1: "Turn your agent’s HTML into a link.",
    lede: "Your agent made an HTML report, chart or page. Ask it to share the file, and get a URL that opens on any device.",
    what: "the HTML file you just made",
    steps: [
      ["Paste the prompt", "Paste it into the agent that made the HTML file."],
      [
        "Agent shares it",
        "Your agent uploads the HTML with its images, styles and scripts, then checks the stored copy.",
      ],
      share,
    ],
    guide: {
      title: "How to share an HTML file from an agent",
      steps: [
        "Ask your agent for one HTML file with the styles, scripts and data inside it.",
        "Open the page or ask the agent to check it. Remove private data and keys.",
        "Paste the prompt from this page. The agent shares the file and gives you the link.",
        "Send the link. The reader opens a page, not an attachment.",
      ],
    },
    facts: [
      [
        "One file or a folder",
        `Your agent can share one HTML file, or a folder with an index.html. The limit is ${limits.files} files and ${size}.`,
      ],
      [
        "Scripts run",
        "Charts, filters and tabs work. The page runs in a sandbox, apart from the rest of Ploplet.",
      ],
      ["Keep it self-contained", selfContained],
      sameLink,
    ],
    examples: true,
    faq: [
      [
        "How do I turn an agent’s HTML file into a URL?",
        "Paste the prompt on this page into the agent that made the file. The agent uploads the HTML and returns the URL.",
      ],
      [
        "Which agents can share an HTML file?",
        "Any agent that can run a command or send an HTTP request. Claude Code, Codex, Gemini CLI, Cursor and OpenCode are examples.",
      ],
      [
        "Why not send the HTML file as an attachment?",
        "Many phones and mail apps do not open an HTML attachment as a page. Images and styles in separate files also get lost. A link opens the full page.",
      ],
      ["Can the HTML file use a CDN or an API?", `No. ${selfContained}`],
    ],
  },
  "/open-html-on-phone": {
    title: "Open your agent’s HTML file on your phone",
    description:
      "Your AI agent made an HTML file on your computer. Get a link from the agent and open the page on your iPhone or Android phone. No app.",
    h1: "Open your agent’s HTML on your phone.",
    lede: "Your agent works on a computer, and you are on the sofa. Ask it for a link, and preview its HTML file on your phone.",
    what: "the HTML file you just made",
    steps: [
      [
        "Ask your agent",
        "Paste the prompt into the agent that made the HTML file.",
      ],
      [
        "Agent sends a link",
        "Your agent uploads the file, checks it and gives you one link.",
      ],
      [
        "Tap the link",
        "The page opens in the browser of your phone. You install no app.",
      ],
    ],
    facts: [
      [
        "iPhone and Android",
        "The link opens in Safari, Chrome and other browsers. Charts, buttons and tabs in the HTML file work.",
      ],
      [
        "Preview, then ask for changes",
        "Tell your agent what looks wrong on a small screen. It publishes a new version, and the page on your phone reloads.",
      ],
      [
        "Ask for a phone layout",
        "Ploplet shows the page as your agent made it. Ask the agent to make it fit a narrow screen.",
      ],
      [
        "Other agent files too",
        "Preview Markdown, CSV, PDF, images and video from your agent in the same way.",
      ],
    ],
    examples: true,
    faq: [
      [
        "How do I open an HTML file on my iPhone?",
        "Ask the agent that made the file to share it with Ploplet. It gives you a link, and the link opens in Safari as a normal page.",
      ],
      [
        "Why does an HTML file not open well from a message or an email?",
        "A phone can show an attached HTML file as a simple preview or as code. Scripts and separate images often do not work there. A link opens the page in the browser.",
      ],
      [
        "Can I use this when the agent runs on a server?",
        "Yes. The agent needs a network connection, not a screen. You get the link in your chat or terminal.",
      ],
      [
        "Do I need an app or an account on my phone?",
        "No. You need only the link from your agent.",
      ],
    ],
  },
  "/markdown-viewer": {
    title: "Markdown viewer: open your agent’s .md files",
    description:
      "Drop an .md file to read it as a clean page in your browser. No upload. Or let your AI agent send you the Markdown file as a link.",
    h1: "Open your agent’s Markdown files.",
    lede: "Agents write plans, notes and reports as .md files. Drop one here to read it as a clean page, or let your agent send you a link.",
    what: "the Markdown file you just made",
    drop: "Markdown file",
    steps: [
      ["Drop the file", "Your browser opens the .md file. It stays on your device."],
      [
        "Need to share it?",
        "Select Get a link. This uploads the file and gives you the same kind of link that an agent gets.",
      ],
      [
        "Skip this next time",
        "Paste the prompt into your agent. It sends you a link for each file that it makes.",
      ],
    ],
    facts: [
      [
        "A page, not raw text",
        "Headings, lists, tables, links and code blocks have a clear layout. You see no # and * signs.",
      ],
      [
        "Readable on a phone",
        "The text fits the screen, and wide tables scroll.",
      ],
      [
        "Agents can read it too",
        "Give the same link to another agent. It gets the text as Markdown.",
      ],
      sameLink,
    ],
    faq: [
      [
        "How do I open an .md file?",
        "Drop it on this page. Your browser shows the Markdown as a formatted page, so you need no editor. If an agent made the file, it can also send you a link.",
      ],
      [
        "What is an .md file?",
        "It is a text file in Markdown. Simple signs mark the headings, lists and links. AI agents use it for plans, notes, reports and instructions.",
      ],
      [
        "Can my agent share more than one Markdown file?",
        `Yes. It can share each file with its own link, or a folder with up to ${limits.files} files that link to each other.`,
      ],
      [
        "Do you upload my Markdown file?",
        "Not when you open it. The file stays in your browser. Get a link uploads it, and then anyone with the link can read it for 72 hours. You can delete the link on the same page.",
      ],
      [
        "Can I edit the Markdown in the viewer?",
        "No. Ask your agent for the change. It publishes a new version at the same link.",
      ],
    ],
  },
  "/csv-viewer": {
    title: "CSV viewer: open your agent’s CSV as a table",
    description:
      "Drop a CSV file to see it as a table that you can sort, in your browser. No upload. Or let your AI agent send you the CSV file as a link.",
    h1: "Open your agent’s CSV as a table.",
    lede: "Your agent collected data and saved a .csv file. Drop it here to read and sort the rows, or let your agent send you a link.",
    what: "the CSV file you just made",
    drop: "CSV file",
    steps: [
      ["Drop the file", "Your browser shows the .csv file as a table. It stays on your device."],
      [
        "Need to share it?",
        "Select Get a link. This uploads the file and gives you the same kind of link that an agent gets.",
      ],
      [
        "Skip this next time",
        "Paste the prompt into your agent. It sends you a link for each file that it makes.",
      ],
    ],
    facts: [
      [
        "Sort by any column",
        "Select a column name to sort the rows. The names stay visible when you scroll.",
      ],
      [
        "No spreadsheet app",
        "The table opens in the browser, on a computer or a phone.",
      ],
      [
        "Large files",
        "This page shows a table with up to 100,000 cells. A link shows up to 5,000 cells as a table, and a larger file as text.",
      ],
      [
        "Unlisted, not secret",
        "Anyone with the full link can read the data. Ask your agent to remove private columns first.",
      ],
    ],
    faq: [
      [
        "How do I view a CSV file without Excel?",
        "Drop it on this page. Your browser shows the rows as a table that you can sort. If an agent made the file, it can also send you a link.",
      ],
      [
        "Do you upload my CSV file?",
        "Not when you open it. The file stays in your browser. Get a link uploads it, and then anyone with the link can read it for 72 hours. You can delete the link on the same page.",
      ],
      [
        "Does it open files with semicolons or tabs?",
        "Yes. The viewer reads the first line and finds the separator: a comma, a semicolon or a tab.",
      ],
      [
        "Can my agent add a chart to the data?",
        "Yes. Ask it for an HTML page with the chart and the table, and share that page in the same way.",
      ],
      [
        "Can another agent use the CSV file?",
        "Yes. Select Remix with agent on the page and paste the prompt into the other agent. It downloads the source file.",
      ],
    ],
  },
  "/pdf-to-link": {
    title: "PDF to link: share the PDF your agent made",
    description:
      "Your AI agent made a PDF. Ask it for a link that opens in any browser. Works with Claude Code, Codex, Cursor and other agents. No account.",
    h1: "Turn your agent’s PDF into a link.",
    lede: "Your agent made a PDF report, invoice or plan. Ask it to share the file, and get a link that opens in the browser.",
    what: "the PDF you just made",
    steps: [
      ["Paste the prompt", "Paste it into the agent that made the PDF."],
      [
        "Agent shares it",
        "Your agent uploads the PDF and checks the stored copy.",
      ],
      share,
    ],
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
        "Anyone with the full link can read the PDF. Do not share a document with secrets.",
      ],
      sameLink,
    ],
    faq: [
      [
        "How do I create a link to a PDF that my agent made?",
        "Paste the prompt on this page into the agent. It uploads the PDF and returns the link.",
      ],
      [
        "Can my agent put more than one PDF behind a link?",
        "Yes. Ask it to share a folder with an index.html page that links to each PDF.",
      ],
      [
        "Can I protect the PDF with a password?",
        "Yes, with Pro. Set a password for the Plop on your dashboard. Without a password, anyone with the link can read the file.",
      ],
    ],
  },
  "/share-claude-artifact": {
    title: "Share a Claude artifact and edit it in Codex",
    description:
      "Made something with Claude? Share the artifact with a link, then edit it with Codex, Cursor or another AI agent. The file is not locked to one app.",
    h1: "Share a Claude artifact with any agent.",
    lede: "You made something with Claude, and want to edit it with Codex. Share the file with a link that people and other agents can open.",
    what: "the artifact you just made",
    steps: [
      [
        "Ask Claude",
        "Paste the prompt into Claude Code, or into another agent that has the artifact file.",
      ],
      [
        "Claude shares it",
        "Claude uploads the files of the artifact and checks the stored copy.",
      ],
      share,
    ],
    guide: {
      title: "Start in Claude, finish in Codex",
      steps: [
        "Open the link that Claude gave you.",
        "Select Remix with agent. This copies a prompt that names every file of the artifact.",
        "Paste the prompt into Codex, Cursor, Gemini CLI or another agent. It downloads the files and edits them with you.",
        "The agent publishes the result and sends you a new link. The first link does not change.",
      ],
    },
    facts: [
      [
        "Every source file",
        "The other agent gets the whole artifact: the page, its images, styles and scripts. It checks that each file is complete.",
      ],
      [
        "Keep one link",
        "Do Claude Code and Codex run on the same computer, as the same user? Then either agent can update the first link.",
      ],
      [
        "Claude can share too",
        "Claude has its own Share button, and most of its public links also open without an account. Use it when you want comments, editors or live data.",
      ],
      [
        "Plain files work best",
        `Ask Claude to build a React artifact into plain HTML first. ${selfContained}`,
      ],
    ],
    examples: true,
    faq: [
      [
        "How do I edit a Claude artifact in Codex?",
        "Ask Claude Code to share the artifact with Ploplet. Open the link, select Remix with agent, and paste the prompt into Codex.",
      ],
      [
        "What does “Publish artifact” mean in Claude?",
        "It makes a public link to an artifact from a chat. Anyone with that link can view and use the artifact. Newer artifacts have a Share button instead, and they stay private until you share them.",
      ],
      [
        "Can I go from Codex back to Claude?",
        "Yes. The same steps work in each direction, and with any agent that can run a command or send an HTTP request.",
      ],
      [
        "Does the reader need a Claude account?",
        "No. A Ploplet link opens in a normal browser, with no login. Most public links from Claude do too.",
      ],
      [
        "Is Ploplet part of Claude?",
        "No. Ploplet is an independent, open source service. Claude is a product of Anthropic.",
      ],
    ],
  },
  "/agent-sites": {
    title: "Share a site your AI agent built",
    description:
      "Your AI agent built a small site, prototype or demo. Ask it for a link and click through every page on any device. No account.",
    h1: "Share the site your agent built.",
    lede: "Your agent built a prototype, a demo or a report with many pages. Ask it for a link, and show the result to anyone.",
    what: "the site you just built",
    steps: [
      ["Paste the prompt", "Paste it into the agent that built the site."],
      [
        "Agent shares it",
        "Your agent uploads the folder and checks each stored file.",
      ],
      share,
    ],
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
      sameLink,
    ],
    examples: true,
    faq: [
      [
        "How do I show someone a site that my agent built?",
        "Paste the prompt on this page into the agent. It uploads the folder and returns one link to the whole site.",
      ],
      [
        "How long does the site stay online?",
        `${limits.hours} hours. Your agent can extend it, up to ${limits.max_days} days after the first version.`,
      ],
      [
        "Is Ploplet a web host?",
        "No. It is for sharing what an agent made, for a short time. Use a static host for a public website.",
      ],
    ],
  },
};

// The hero shows what a reader gets: a link, its status and its seal. The
// link is the benchmark example, which stays online until 2100, so the card
// shows no expiry.
const heroLink = "pehanu-rimire-humimu-nirama";

const dropZone = (kind: string) => `
    <div id="drop" data-accent="${brand.accent}" data-max="1048576">
      <input id="drop-file" class="sr" type="file" accept=".md,.markdown,.csv">
      <label for="drop-file"><b>Drop a ${kind} here</b><span class="btn primary">Choose a file</span></label>
      <p class="meta">It opens in your browser. Nothing is uploaded until you ask for a link.</p>
      <p id="drop-state" role="status"></p>
      <div id="drop-view" hidden>
        <div class="row"><b id="drop-name"></b><button id="drop-get" type="button" class="btn primary">Get a link</button></div>
        <div id="drop-link" class="row" hidden><a id="drop-url" class="addr" target="_blank" rel="noopener"></a><button id="drop-copy" type="button" class="btn primary" aria-live="polite" data-copy="" data-done="Link copied">Copy link</button><button id="drop-delete" type="button" class="btn secondary">Delete link</button></div>
        <iframe id="drop-frame" title="Your file" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
      </div>
    </div>`;

export const hero = (
  h1: string,
  lede: string,
  prompt: string,
  drop?: string,
) => `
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
    ${drop ? dropZone(drop) : ""}
    ${code(prompt, drop ? "Did your agent make this file? Next time, let it send you the link" : "Paste this into your agent")}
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
${hero(page.h1, page.lede, prompt, page.drop)}
<section class="wrap block">
  <h2>How it works</h2>
  ${stepList(page.steps.map((step, i) => [["paste", "upload", "live"][i], ...step]))}
</section>
${page.guide ? `<section class="wrap block"><h2>${escape(page.guide.title)}</h2><ol class="guide">${page.guide.steps.map((step) => `<li>${escape(step)}</li>`).join("")}</ol></section>` : ""}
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

/** Counts a copied prompt. It sends the address of the page only. */
export const landingScript = `
document.querySelector('.code [data-copy]').addEventListener('click',()=>navigator.sendBeacon('/v1/count',new Blob([JSON.stringify({event:'prompt',page:location.pathname})],{type:'application/json'})));
`;

export const landingStyle = `
#drop{margin-bottom:24px;padding:28px;border:2px dashed var(--line);border-radius:24px;text-align:center}
#drop.over{border-color:var(--accent);background:var(--soft)}
#drop label{display:flex;align-items:center;justify-content:center;gap:12px 24px;flex-wrap:wrap;cursor:pointer;font-size:21px}
#drop input:focus-visible+label .btn{outline:2px solid var(--accent);outline-offset:3px}
#drop-state{scroll-margin-top:20px}
#drop-state:not(:empty){margin-top:12px}
#drop-view{margin-top:20px;text-align:left}
#drop-view .row{margin-bottom:14px}
#drop-view [hidden]{display:none}
#drop-name{flex:1;overflow-wrap:anywhere}
#drop-url{flex:1 1 300px}
#drop-frame{display:block;width:100%;height:75vh;border:1px solid var(--line);border-radius:14px;background:#fff}
.steps{grid-template-columns:repeat(3,minmax(0,1fr))}
.guide{margin:40px 0 0;padding-left:1.6em;max-width:44em;display:grid;gap:16px;font-size:19px}
.guide li{padding-left:8px}
.guide li::marker{font:500 17px var(--mono);color:var(--accent)}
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

${page.guide ? `## ${page.guide.title}\n\n${page.guide.steps.map((step, i) => `${i + 1}. ${step}`).join("\n")}\n\n` : ""}## Good to know

${page.facts.map(([title, text]) => `- ${title}: ${text}`).join("\n")}

${page.faq.map(([q, a]) => `## ${q}\n\n${a}\n`).join("\n")}`;

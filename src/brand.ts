import type { Brand } from "./core/ui";

// Product-local brand values. The shared theme lives in src/core/ui.ts.
export const brand: Brand = {
  name: "Ploplet",
  stem: "Plop",
  verb: "Publish",
  // Vermilion, the color of a seal.
  accent: "#C8361B",
  // The mark is a seal that spells "Ploplet" in kana: プロプ, then レット.
  seal: [
    ["pu", "ro", "pu"],
    ["re", "ッ", "to"],
  ],
  links: [
    {
      title: "Use cases",
      items: [
        ["Share a Claude artifact", "/share-claude-artifact"],
        ["HTML to link", "/html-to-link"],
        ["HTML on your phone", "/open-html-on-phone"],
        ["PDF to link", "/pdf-to-link"],
        ["Markdown viewer", "/markdown-viewer"],
        ["CSV viewer", "/csv-viewer"],
        ["Agent sites", "/agent-sites"],
      ],
    },
    {
      title: "Product",
      items: [
        ["Examples", "/#examples"],
        ["How it works", "/#how"],
        ["Pricing", "/#pricing"],
        ["Your Plops", "/dashboard"],
        ["Questions", "/#questions"],
        ["Terms", "/terms"],
        ["Privacy", "/privacy"],
      ],
    },
    {
      title: "For agents",
      items: [
        ["Agent instructions", "/SKILL.md"],
        ["HTTP guide", "/http.md"],
        ["Credentials", "/auth.md"],
        ["OpenAPI", "/openapi.json"],
      ],
    },
    {
      title: "Open source",
      items: [
        ["GitHub", "https://github.com/nibzard/ploplet"],
        ["npm", "https://www.npmjs.com/package/ploplet"],
      ],
    },
  ],
};

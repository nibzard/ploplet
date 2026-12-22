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
};

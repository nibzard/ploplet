import type { Brand } from "./core/ui";

// Product-local brand values. The shared theme lives in src/core/ui.ts.
export const brand: Brand = {
  name: "Ploplet",
  stem: "Plop",
  verb: "Publish",
  accent: "#B93A14",
  // A drop landing: the plop.
  glyph:
    '<path d="M12 5.5c2.6 3 4.2 5.3 4.2 7.4a4.2 4.2 0 0 1-8.4 0c0-2.1 1.6-4.4 4.2-7.4z" fill="#fff" stroke="none"/><path d="M6.5 19h11"/>',
};

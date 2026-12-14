# Viewer links

Reviewed 2026-12-14.

Generated 1,000 candidates with [Fenrin 0.2.1](https://github.com/nibzard/fenrin/tree/21c5c243756a9160b142280ef476071a3b854a92) using `fenrin --config japanese --seed 42 1000`. Selected 32 short names and converted them to lowercase in [links.ts](../src/core/links.ts). The Worker generates an independent 16-byte token per new Plop. The stored path stays stable if the list changes.

The [shared contract](../../letware/spec.md#recipient-links) reserves name-only paths for public items. Ploplet currently supports unlisted items only.

Open question — when should Ploplet introduce public items and custom names?

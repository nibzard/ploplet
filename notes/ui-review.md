# Ploplet interface review

2026-12-14. Checked the [homepage](../src/routes.ts) and [viewer](../src/handlers/viewer.ts) in Chromium at desktop width and 390 × 844. Used the local Adriatic postcard.

The homepage copy action confirms success. The example address wraps in the phone illustration. The viewer keeps the postcard visible until readers open the menu. The menu shows the filename, version and expiry. The agent action copies a reading prompt. Hiding controls removes the visible menu button.

Open questions for user testing — can readers find sharing without help? Do they understand who can read the link before publishing?

## Follow-up on 2026-12-14

The [examples](../src/examples.ts) use fixed content and the regular isolated viewer. The [homepage](../src/routes.ts) presents expiry next to the prompt. Confirmed mobile layout and fallback sharing in Chromium. See [manual checks](../DOGFOODING.md). Open question — how does the native share sheet display the title on each mobile platform?

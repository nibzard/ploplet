# Ploplet Economics, Pricing Strategy & Painted-Door CTA

Date: 2026-12-22.

## 1. Real Baseline (Production D1 & Examples)

Measured from the live `ploplet` D1 database (12 active Plops, 94 KB DB size) and `examples/`:

| Bucket | Share | Size range | Files / Plop | Examples |
| --- | --- | --- | --- | --- |
| Text / Markdown / Code | 50% | `0.05 – 8.5 KB` | 1 | Agent reports (`8.5 KB`), Markdown previews (`0.9 KB`), snippets |
| Self-contained HTML | 25% | `179 – 273 KB` | 1–2 | `rayuka` (`180 KB`), `miyuma` (`273 KB`), `marinebio` (`1.8 MB`) |
| Media-heavy bundles | 25% | `3.2 – 9.7 MB` | 6–42 | `kinato` (`3.2 MB` w/ MP4), photo galleries (`4.7 – 9.7 MB`, 42 JPEGs) |

* **Median:** `8.5 KB`, `1 file`
* **Mean:** **`1.51 MB`**, **`8.3 files`**
* **Modeled blended lifecycle:** `1.5 MB` avg, `8 files`, `1.3 versions/Plop`, `15 views/Plop` (including chat unfurlers), `10–20 Plops/MAU/mo`, `2.5%` free-to-paid conversion.

---

## 2. Cloudflare Cost Model (2026–2027 Rates)

Assumes Cloudflare Workers Paid (`$5/mo` base), R2 Standard at **`$0.0185/GB-mo`** (2027 rate), **$0 egress**, WebSocket Hibernation in `LiveRoom`, R2-cached `resvg-wasm` OG cards, and 72-hour ephemeral auto-purge (`0.1` month avg residence).

| Stage | MAU | Plops / mo | Resident R2 | Workers | D1 | R2 (Storage / Class A / Class B) | DO | **Total CF / mo** | **Cost / Plop** |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| **Early** | 1,000 | 10,000 | 4 GB | $0.00 | $0.00 | $0.00 | $0.00 | **$5.00** | $0.00050 |
| **Growing** | 10,000 | 150,000 | 79 GB | $2.94 | $0.00 | $7.11 *(1.28 / 3.87 / 1.96)* | $0.22 | **$15.27** | $0.00010 |
| **Breakout** | 100,000 | 2,000,000 | 1,390 GB | $80.00 | $0.00 | $203.19 *(25.53 / 107.10 / 70.56)* | $4.74 | **$292.93** | $0.00015 |

### Per-Subscriber Steady-State Economics (Month 12 Accumulation)

| Persona | Plops / mo | Avg Size | Kept Forever | Stored (Mo 12) | CF COGS / mo | Net @ `$5/mo` | Net @ `$9/mo` | Net @ `$59/yr` *($4.92/mo)* |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Typical Pro** | 30 | 1.5 MB | 30% | 0.16 GB | **$0.0075** | $4.39 *(88%)* | $8.23 *(91%)* | $4.68 *(95%)* |
| **Heavy (p95)** | 200 | 2.5 MB | 50% | 2.95 GB | **$0.0991** | $4.30 *(86%)* | $8.14 *(90%)* | $4.59 *(93%)* |
| **Extreme (p99)** | 1,000 | 5.0 MB | 70% | 41.16 GB | **$1.0795** | $3.32 *(66%)* | $7.16 *(80%)* | $3.61 *(73%)* |

*(Polar fees modeled at `4% + $0.40/tx`. Annual billing cuts Polar's fee drag from `12%` at `$5/mo` down to `4.7%` at `$59/yr`.)*

### Key Economic Rules
1. **Do not price below `$5/mo`.** Below `$5`, Polar's `$0.40` fixed fee eats 17–24% of revenue and ultra-cheap pricing undermines trust in "permanent" links.
2. **Sell annual first (`$59/yr`, anchored against `$9/mo`).** Eliminates subscription fatigue, cuts payment fees by 60%, and matches how developers expense small utilities (one receipt/year).
3. **Protect "Infinite Plops" with a quiet fair-use rail.** Soft 100 GB active storage ceiling (`$1.85/mo` R2 cost at max) + ToS prohibiting raw backup/CDN dumping.
4. **Password-protected secret Plops add ~$0 infra cost.** PBKDF2/scrypt hash in D1 + signed `HttpOnly` cookie + blocking unauthenticated reads on `/:slug`, `.md`, `.json`, `/og.png`, and `/v/...`.

---

## 3. Tier Structure

| Tier | Price | Target | Included |
| --- | --- | --- | --- |
| **Free** *(Live now)* | **$0** | Everyone (viral wedge) | Unlimited 72-hour unlisted Plops (extendable to 30d), 20 MiB, 100 files, 10 versions, Remix with agent, OG cards. No account. |
| **Single Keep** *(Decoy / impulse)* | **$2 once** | Occasional / anti-subscription | Keep 1 Plop permanent (for as long as Ploplet operates) + optional password. Zero recurring billing. |
| **Pro — Infinite Plops** *(Primary paid tier)* | **$59/yr** *($4.92/mo)* or **$9/mo** | Developers & heavy agent users | **Unlimited permanent Plops**, **password-protected secret Plops**, 100 MiB per Plop, 50 versions, portable CLI login across any machine/CI, soft 100 GB fair use. |
| **Studio / Letware All** *(Future)* | **$19/mo** *(Studio)* / **$99/yr** *(Letware All)* | Consultants, agencies, suite buyers | Custom domains, unbranded viewer, view counts, shared team tokens / access to Plotlet & Passlet. |

---

## 4. Proposed Pricing & Painted-Door Signup Section

**Goal:** Drop this directly onto the home page (between **How it works** and **Questions**) and link to it from the viewer dock's expiry area (`"Keep forever →"`). Since billing isn't built yet, clicking the CTA opens a lightweight email/intent capture (or `mailto:` / single-field form posted to a Worker endpoint) so the moment real people sign up, we build and ship Pro.

### Layout & Copy Proposal

```markdown
## Keep links forever. Lock them behind a password.

Free Plops stay unlisted and vanish after 72 hours. When a report matters—for a client,
a teammate, or your own archive—lock it down and keep it live as long as you want.

┌──────────────────────────────┐  ┌────────────────────────────────────────┐  ┌──────────────────────────────┐
│  FREE                        │  │  PRO · INFINITE PLOPS   [Save 45%]     │  │  SINGLE KEEP                 │
│  $0                          │  │  $59 / year  (or $9/month)             │  │  $2 one-time                 │
│  No account. Start now.      │  │  $4.92/mo · One receipt a year         │  │  No subscription. Ever.*     │
│                              │  │                                        │  │                              │
│  ✓ Unlimited 72-hour Plops   │  │  ✓ Unlimited permanent Plops           │  │  ✓ Keep 1 Plop forever*      │
│  ✓ Extendable up to 30 days  │  │  ✓ Password-protected secret Plops     │  │  ✓ Optional password lock    │
│  ✓ Up to 20 MiB & 100 files  │  │  ✓ Up to 100 MiB & 50 versions         │  │  ✓ Up to 100 MiB             │
│  ✓ Live reload & OG cards    │  │  ✓ Update from any machine or CI       │  │  ✓ Instant upgrade by link   │
│                              │  │  ✓ Full export if you ever cancel      │  │                              │
│  [ Copy agent prompt ]       │  │  [ Get Pro — Founding Access → ]       │  │  [ Keep one Plop for $2 ]    │
└──────────────────────────────┘  └────────────────────────────────────────┘  └──────────────────────────────┘

Founding access: Pro is rolling out now. Enter your email to claim founding pricing
($59/yr locked in)—we'll set up your account personally and never charge until it's live.

[ you@domain.com ]  [ Reserve Founding Access ]
No spam. No card required today. Cancel or export everything in one click.
```

### Sales & Behavioral Psychology Built Into This Section

1. **Center-stage decoy framing (3 cards, middle highlighted):**
   * **Free** anchors zero-friction trust (they can use the product in 10 seconds before paying).
   * **Single Keep (`$5 once`)** neutralizes subscription fatigue *and* acts as a **mathematical decoy**—anyone who publishes even 1 permanent report a month immediately sees `$59/yr` for *unlimited* Plops is an obvious win.
   * **Pro (`$59/yr` vs `$9/mo`)** puts the annual price first in large display type (`Newsreader`), with `$4.92/mo · One receipt a year` directly addressing developer expense-report psychology.
2. **Outcome-led headline, not feature jargon:**
   * *"Keep links forever. Lock them behind a password."* leads with the two concrete moments of pain (expiry anxiety + sharing sensitive work) rather than "Cloud storage tiers."
3. **Zero-risk painted-door honesty (no fake checkout):**
   * Explicitly stating *"Pro is rolling out now—reserve founding pricing (`$59/yr` locked in), no card required today"* avoids the backlash of a broken fake checkout while giving early adopters a real incentive (**price lock + personal onboarding**) to hand over their email.
   * Tracking **which button they clicked** (`pro_annual`, `pro_monthly`, `single_keep`) before submitting their email gives clean, quantitative demand data on both pricing and feature pull.
4. **Moment-of-pain secondary trigger (in the viewer dock):**
   * Right next to `Expires in 72 hours` in the viewer panel, add a subtle link: `Keep forever · Lock →` pointing to `/#pricing`. Readers and creators see it at the exact second they care about losing the link.
5. **Anti-lock-in trust signal:**
   * *"Full export if you ever cancel"* directly answers the developer objection to hosting permanent artifacts on a small indie service.

---

## 5. Trigger to Build Billing

* **Build it when:** You get **5–10 real signups** (or even 1–2 enthusiastic founding customers willing to pay immediately via a Polar link).
* **Smallest v1 scope to ship Pro:**
  1. Passwordless magic-link login (`owners` table + Cloudflare Email Sending).
  2. Polar checkout for `$59/yr` (`$9/mo` fallback) and optional `$5` one-time Keep.
  3. Two columns on `plops`: `owner_id` (sets `expires = MAX_SAFE` while active) and `password_hash` (gates viewer, `.md`, `.json`, `/og.png`, and `/v/...` behind a signed `HttpOnly` cookie).
  4. `ploplet login` in the CLI to store an account token in `PLOPLET_HOME`.

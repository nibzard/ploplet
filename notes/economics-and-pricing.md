# Ploplet economics and pricing research

Historical estimates from 2026-12-22. Use the [paid plan](../paid-plan.md) for current requirements.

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

## Offer review on 2026-12-24

The [live website](https://ploplet.xyz/#pricing) and [pricing implementation](../src/routes.ts) agree. Free is live. Pro costs $59 annually or $9 monthly. Single Keep costs $2 once. Both paid offers collect reservations. The [paid plan](../paid-plan.md) replaces the earlier pricing mockup and implementation proposal.

Use [confirmed choices](../src/handlers/waitlist.ts) to review interest by plan. The original review point was 5–10 confirmed signups or 1–2 people ready to pay. Verify willingness to pay separately. A reservation carries no charge.

The cost estimates above use historical assumptions. Check actual provider fees, retained bytes, reads, version counts and support cost before setting a fair-use policy. The website gives no fixed account storage cap.

## Open questions

- How much storage do permanent links use after cancellation?
- Does the 100 MiB limit apply per snapshot or across retained versions?
- Which requests justify building Single Keep after Pro?

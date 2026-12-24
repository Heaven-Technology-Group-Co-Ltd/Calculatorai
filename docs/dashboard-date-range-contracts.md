# Dashboard date-range and metric contracts

Status: OPT-07.9.4, 2026-12-23. Applies to the admin dashboard on `integration/opt07-1`.
This is a **labels-first** contract: the 7/30/90 presets already drive some metrics and deliberately do not drive others. Every displayed metric states its own clock; no fixed widget was silently rewired.

## Clock definitions

- **T0**: server request clock (`Date.now()`) captured independently by each API request. Widgets loaded together can therefore differ by a few milliseconds at a boundary.
- **Rolling N days**: exact elapsed `N × 86,400,000 ms`, not N local calendar dates. Lower eligibility is inclusive: `timestamp >= T0 - N days`. The raw and reporting-RPC aggregates below do not clamp future-dated rows; the traffic snapshot also has an explicit upper bound. `+07:00`, `Z` and other offsets name the same instants; compare parsed instants, not timestamp text.
- **Selected**: the header pill value `7 days`, `30 days` or `90 days`, sent as `days=N`. Only widgets carrying badge `Selected · N days` follow it.
- **Fixed**: a widget-owned clock/badge that stays unchanged when the header pill changes.
- **UTC month**: payment chart buckets use `created_at AT TIME ZONE 'UTC'` (raw JS equivalent: convert the instant to UTC, then take YYYY-MM). Local Bangkok month starts after UTC midnight can belong to the previous UTC month.
- The browser selection is view-local. Synthetic navigation observed a reset to the default 7-day pill when moving from Overview to Finance. Custom range is not offered by the dashboard controls and is not part of this contract.

## Selected-range widgets

| Surface / widget | Metric and exact rule | Clock | Visible badge | Synthetic truth (fresh fixture, T0 ≈ 2026-12-23 19:xx +07) |
| --- | --- | --- | --- | --- |
| Overview KPI **Active Users** (`/api/stats`, raw and P52) | Count users with `last_active_at >= cutoff`. Null activity is excluded; account creation date is irrelevant. | Selected rolling N days | `Selected · N days` | 7d **4**, 30d **7**, 90d **10** from twelve users including ±1s activity rows. |
| Finance KPI **Gross payments (selected range)** (legacy i18n key `dashboard.finance.mrr`), Overview **System Health** gross, both **RevenueChart** uses | Sum original `amount_cents` for statuses `succeeded`, `partially_refunded`, `refunded` with `created_at >= cutoff`. Failed and pending are excluded. Refunded/partially refunded payments remain at original gross; processed refund amounts are **not** subtracted. Displayed as USD. | Selected rolling N days | `Selected · N days` | 7d **$31.11** (3,111¢), 30d **$164.43** (16,443¢), 90d **$654.42** (65,442¢). |
| Finance KPI **ARPU** | Selected gross in USD divided by **all registered user accounts at request time**, including free/banned/inactive accounts. Denominator is not filtered by the pill. Null when there are no accounts. | Numerator: selected rolling N days; denominator: all-time stock | `Selected · N days` | Users = 12; 7d **$2.59**, 30d **$13.70**, 90d **$54.54** displayed (unrounded API values $2.5925 / $13.7025 / $54.535). |
| Finance KPI **Refunds** | Count refund rows with `status = 'processed'` and `created_at >= cutoff`. This is a count, not a dollar amount. Requested and failed rows are excluded. | Selected rolling N days | `Selected · N days` | 7d **3**, 30d **6**, 90d **9**, including processed rows at ±1s around each cutoff. |
| **RevenueChart** monthly points (`monthlyRevenue`) | Same included gross payment rows as above, grouped by **UTC calendar month** of `created_at`, ascending bucket. A selected range can contain partial months; points are not complete-month MRR. Raw JS and P52 SQL produce the same buckets/totals. | Selected rolling N days, then UTC-month grouping | `Selected · N days` | 7d: 2026-12 **$31.11**. 30d: 2026-11 **$91.10**, 2026-12 **$73.33**. 90d adds 2026-09 **$325.55** and 2026-11 becomes **$255.54**. The included `2026-12-01T00:30:00+07:00` payment is instant 2026-11-30T17:30Z and buckets to **2026-11**. |
| Overview **System Health → Gross payments** | Same selected gross value as `/api/stats.monthlyRevenue`, raw or `p52_payment_months`. | Selected rolling N days | `Selected · N days` next to the gross item | Matches Finance gross in every phase: $31.11 / $164.43 / $654.42. |

## Fixed-clock and all-time widgets

| Surface / widget | Metric and exact rule | Clock | Visible badge | Synthetic truth (unchanged across header selection) |
| --- | --- | --- | --- | --- |
| Overview KPI **Total Users** | `count(users)`, all accounts. | All-time snapshot | `All time` | **12**. |
| Overview KPI **Conversion Rate** | From sessions payload: distinct named sessions with a calculation inside the window, divided by all sessions in the window. Anonymous page views add one session each and cannot convert; round to whole percent. | Fixed rolling 7 days; ignores `days` | `Fixed · last 7 days` | **50%** (3 converted / 6 total). |
| Overview KPI **Bounce Rate** | Named sessions with exactly one page view plus each anonymous view, divided by total sessions; round to whole percent. | Fixed rolling 7 days | `Fixed · last 7 days` | **67%** (4 bounced / 6 total). |
| **FormulaHeatmap** (Analytics) | Count `formula_usage` rows by `formula_id` including anonymous calculations. Sort count descending, then id ascending. Intensity = count / top count × 100. | Fixed rolling 7 days from sessions API | `Fixed · last 7 days` | Twelve calculations: geo_circle **5** (100), pyth_c **3** (60), trig_sin **2** (40), biz_compound_interest **1** (20), deriv_power **1** (20). A row at cutoff−1s is excluded. |
| **Devices** (Overview and Analytics) | Among page views in the window, count one device per named `session_id` using its most recent view's User-Agent; each anonymous view counts separately. Classify tablet (tablet/iPad) before mobile (mobile/android/iPhone/iPod), else desktop. Percentages use largest-remainder rounding to total 100. | Fixed rolling 7 days; `days` does not alter it | `Fixed · last 7 days` | Desktop **2** (33%), Mobile **3** (50%), Tablet **1** (17%). Boundary−1s tablet is excluded; boundary+1s mobile is included. |
| **Website Traffic** area chart (`/api/stats.visitorChart`) | Seven server-local calendar days ending today: `[local midnight D−6, local midnight D+1)`, one point per day. Visitors = distinct named sessions + one per anonymous view in that day; views = all page views in that day. This is not the rolling 7×24h device window. | Fixed last 7 server-local calendar days | `Fixed · last 7 calendar days` | Six preceding local dates zero; 2026-12-22 visitors **1**, views **1**; 2026-12-23 visitors **4**, views **7**. Rows around now−7d fall before local D−6 00:00 and are absent here though inside rolling device/activity eligibility. |
| **Top Pages** (`/api/analytics/traffic`) | Count every page-view row in snapshot by path, top 10 by views then path ascending; UI renders first 8. Counts views, not visitors. | Fixed snapshot `[T0−30×24h, T0)`: lower inclusive, upper exclusive | `Fixed · last 30 days` | Total **11**: /formulas **4**, / **3**, /about **2**, /pricing **2**. Row at cutoff−1s excluded; at +1s included. |
| **Geography** (Analytics, same traffic response) | Count page-view rows in the 30-day snapshot by trimmed country; null/blank becomes `unknown`. Top 10 by views then name ascending. API percentage = `round(views / totalViews × 100)` per row. UI bar = views / leading count × 100%. | Fixed snapshot `[T0−30×24h, T0)` | `Fixed · last 30 days` | Thailand **6** (55%), Japan **4** (36%), unknown **1** (9%); bar widths 100% / 66.6667% / 16.6667%. |
| **Referrals** (traffic payload; not currently rendered as a dashboard block) | Count rows by referrer hostname; empty/invalid → unknown; top 5 by views then source ascending. | Fixed rolling 30-day snapshot | No block badge (payload contract only) | unknown **4**, www.bing.com **4**, www.google.com **3**. |
| **ConversionFunnel** (Overview and Analytics) | Visits = all page-view rows in window incl. anonymous. Engaged = distinct non-null `session_id` in page views. Calculated = distinct non-null `session_id` in formula usage (not intersected with Engaged). Returned = named sessions with more than one page view. Percentages = round(count / visits × 100); bar widths relative to visits/max. | Fixed rolling 30 days; ignores `days` | `Fixed · last 30 days` | Visit **11** (100%, bar 100%), Engaged **7** (64%, 63.6364%), Calculated **5** (45%, 45.4545%), Returned **2** (18%, 18.1818%). Calculated includes sessions whose formulas are inside 30d but outside fixed 7d; ±1s rows decide at cutoff. |
| **Plan Breakdown** (Finance) | Distribution of current `users.plan` across every account. Missing/blank plan normalizes to `free`. Sort count descending then plan name ascending. This is membership stock, not paid subscriptions or payments. | All-time snapshot; ignores `days` | `All time` | free **5**, basic **2**, pro **2**, enterprise **1**, lifetime **1**, monthly **1**. Unchanged at every pill value. |
| Overview **System Health → Active Sessions** | Distinct non-null `session_id` rows plus each anonymous row whose page-view timestamp is within 300,000 ms of request time. | Live rolling 5 minutes | `Live · last 5 minutes` | **2** (named sA with a view 4 minutes ago + anonymous view 30 seconds ago). |
| Overview **Recent Activity** | Newest user signups, API returns latest 8 and widget renders latest 6. | All-time latest items | `All time · latest 6` | First item QA Range Target. |
| Finance KPI **Churn** | Not computed. Always displays `—` and has no numeric/time contract. | Unsupported | None | `—`. |

## Explicit non-goals and cautions

- Gross payments is **gross of processed refunds** by design; do not interpret it as net revenue or MRR. Refunds card is a processed-row count, not refunded cents.
- ARPU is revenue per registered account in the selected gross period, not revenue per active user or per paying subscriber.
- Plan Breakdown is users.plan membership, including free members; subscriptions table changes are not its source.
- Fixed widgets intentionally remain comparable while the pill changes; they are not stale selected metrics. The visible badges and this table are the authority. If product later wants every widget to follow one selected period, that is a separate API/RPC change with new acceptance criteria.
- Out of scope: adding a custom-date backend, clamping future-dated rows, redefining traffic counters, hosted QA, persistent database changes, push/merge/deploy. The earlier synthetic fixture's page-view ingestion route remains intercepted in the browser; this harness writes fixtures directly to a disposable loopback database.

## Evidence and reproduction

- Synthetic data/oracle: [fixture.mjs](../qa/opt794/fixture.mjs). Built-runtime E2E: [dashboard-ranges.mjs](../qa/opt794/dashboard-ranges.mjs).
- Fixture covers all three rolling cutoffs at ±1 second for user activity, payments, refunds, page views and formulas; explicit +07:00 timestamps on every inserted row; a +07 month-start payment that buckets to the previous UTC month; excluded failed/pending/requested rows.
- Each rolling-boundary UI phase re-anchors fixture timestamps immediately before a real range-control click or fresh analytics fetch, then checks a sub-second age guard. This is required because +1s rows should fall out once a rolling window advances by one second. The dedicated fixed-API and Analytics navigation phases are also re-anchored immediately before their reads.
- Run after `pnpm build`, with disposable PostgreSQL 17 and temporary Playwright outside the app:
  ```powershell
  $env:OPT793_RUNTIME = Join-Path $env:TEMP 'opt793-runtime'
  $env:OPT079_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
  $env:OPT079_PLAYWRIGHT = Join-Path $env:OPT793_RUNTIME 'node_modules\playwright-core'
  node qa/opt794/dashboard-ranges.mjs
  # RPC path: $env:OPT794_REPORTING_RPC = 'true'; node qa/opt794/dashboard-ranges.mjs
  ```
- Observed 2026-12-23 on PG17.12, PostgREST16.8, Chromium159.0.8154.113, built Next production with real admin login: **15 PASS** for `P52_REPORTING_RPC=false` and the same checks for `P52_REPORTING_RPC=true`; no browser HTTP ≥400/page errors; 390×844 Overview/Finance/Analytics visible badges with no horizontal document overflow. Temporary clusters/binaries live outside the repository; no secrets are stored here.

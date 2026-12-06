# Service health — morning dashboard

A page an operations lead can open first thing and know, in under a minute, **which service needs attention and whether spend is on track**.

Node (Express) API + React (Vite) front end. Built for the 30-day, 8-service usage export in `data/service-usage.json`.

## Run it

```bash
npm start
```

Then open **http://localhost:3000**. Requires Node 18+.

`npm start` installs dependencies, builds the React app and starts one Express server that serves both the API and the page.

```bash
npm test          # 13 tests: data cleaning + metrics/alerts (Node's built-in test runner)
npm run dev       # API on :3000 + Vite dev server with hot reload on :5173
```

## What the page shows (top to bottom)

1. **Needs attention.** The page flags any service that got worse in the last 7 days compared with the 7 days before. With this data it flags **search** as critical, worsening **since Wed Oct 21**:
   - error rate went from 0.84% to 2.70%
   - p95 latency went from 331 ms to 1,059 ms

   One click narrows the page to that service.
2. **Three numbers**, each compared with the previous week:
   - **Error rate** (errors ÷ requests): is reliability getting better or worse overall?
   - **Biggest latency change**: which service has slowed down the most?
   - **Daily cost run-rate**, plus **cost per 1k requests**. The second number says whether a cost change comes from more traffic or from each request getting more expensive. Here spend is up 5% but unit cost is flat, so it is tracking traffic.
3. **Chart by day**: error rate, p95, cost or requests, one line per service. A shaded band marks the 7-day window the numbers compare.
4. **Service table**: sortable, with week-over-week change and a sparkline for each service. Click a service to narrow the page to it.
5. **Data quality**: every row that was changed or dropped, and why.

**Filters:** service chips, a service search box (filters the chips and the table), date presets (7 / 14 / 30 days) and a custom date range. Every number above respects the filters.

### Why week over week

Traffic drops about 40% every Saturday and Sunday. Comparing a day with the day before would set off false alarms every Monday, and a fixed threshold would miss slow drifts. Comparing whole 7-day blocks cancels out the weekend effect.

### Alert rules (`server/metrics.js`, `THRESHOLDS`)

| Signal | Warning | Critical |
|---|---|---|
| Error rate | at least 1.5× the previous week **and** at least 0.5% | at least 2% |
| Avg daily p95 | at least 1.3× the previous week | at least 2× |
| Cost per 1k requests | at least 1.25× the previous week | — |

The **"since"** date is the first day from which the metric stayed above the limit every day. The limit is the alert ratio applied to the service's baseline: the period before the two compared weeks.

## Rough edges in the data and what I did

All cleaning lives in one pure function, `server/clean.js` → `cleanData(raw)`. It returns the clean rows **and** a list of every decision made, and the page shows that list.

| # | Problem | What I did | Why |
|---|---|---|---|
| 1 | `payments-api` on 2026-10-12 appears **twice, identical** | Dropped the copy | Counting it twice would inflate that day |
| 2 | `search` on 2026-10-09 has **cost −130.28** | Used **130.28** and logged it | A cost can't be negative, and 130 matches the days around it. It looks like a sign error, not a refund |
| 3 | **`p95_ms` is null** for `media-resize` on 10-05 and `auth-api` on 10-15 | Kept the row and left it out of latency figures only | The requests, errors and cost on those rows are still valid |
| 4 | **`Payments-API`** on 10-19: case-variant name, with 588k requests and p95 46 ms | **Set aside**: kept out of all numbers and shown on the page | Lowercasing it would give payments-api **two rows** that day, about 7× its normal traffic. The numbers match web-gateway, which has no row on 10-19, so the row is probably web-gateway mislabelled. I flag it instead of guessing |
| 5 | **web-gateway has no row** on 10-19 (a result of #4) | Left as a gap in the chart, not filled in | Filling it in would make up data |
| 6 | Rows **out of date order** (`ledger` on 10-25 comes after the 10-26 rows) | Sorted by date, then service | Charts and "since" detection assume date order |
| — | Weekend traffic dips | Not an error; handled by comparing whole weeks (see above) | |

The cleaner also guards against problems this file doesn't have: malformed rows, errors greater than requests, two rows for the same service and day with different numbers, and unknown service names. Each one is logged, not silently passed through.

**Totals:** 241 raw rows → 239 used, with 6 issues logged.

## Checking my own work

- `server/clean.test.js` tests each cleaning rule on small handmade inputs, plus one test on the real file. That test asserts 239 usable rows, 30 days, 8 services, the exact list of issues, no negative costs, and sorted output.
- `server/metrics.test.js` checks:
  - error rate is calculated as errors ÷ requests
  - week windows line up
  - **only `search`** is flagged on the real data, as critical since Oct 21
  - **nothing** is flagged when the range ends Oct 18, before the regression started
  - the filters actually filter
- I also clicked through the running page: filters, presets, search, sorting, the data-quality panel, and the browser console (no errors).

## Project layout

```
data/service-usage.json   the export, unchanged
server/clean.js           raw → clean rows + issue log (pure, tested)
server/metrics.js         aggregates, week-over-week, alert detection (pure, tested)
server/index.js           Express: /api/summary, /api/usage, /api/data-quality + serves the built page
client/src/App.jsx        the page (React + Recharts)
```

### API

| Endpoint | Returns |
|---|---|
| `GET /api/summary?services=a,b&from=YYYY-MM-DD&to=YYYY-MM-DD` | the headline numbers, alerts, per-service table and daily series for that filter |
| `GET /api/usage?services=&from=&to=` | cleaned daily rows |
| `GET /api/data-quality` | raw and clean row counts, and every issue with the action taken |

## What I'd change with more time

- **Clean data on the way in, not when the server starts.** In a real system I'd validate rows as they arrive, write them to a database (SQLite or Postgres) with a unique key on (date, service), and send bad rows to a review queue. Today, if the next export fixes or changes something, every decision is made again silently. The quarantined `Payments-API` row should have a human resolve it once, not be guessed at on every server start.
- **Use a real p95.** "Avg daily p95" is the mean of the daily p95 values, which is an approximation. Ideally the export would include latency histograms so the p95 can be calculated correctly over any date range.
- Smaller items:
  - per-service charts on their own scales: reports runs about 1 s, web-gateway about 45 ms, and they share one axis today
  - keep the filter state in the URL so a filtered view can be linked
  - dark mode
  - split the Recharts bundle out of the main JavaScript file (about 565 kB unminified)

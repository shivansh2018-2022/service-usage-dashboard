// Pure functions that turn cleaned rows into what the page shows.

const DAY = 86_400_000;
export const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);

const sum = (rows, key) => rows.reduce((t, r) => t + (r[key] ?? 0), 0);
const round = (n, d = 2) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

/** Aggregate a set of rows into one block of numbers. */
export function aggregate(rows) {
  const requests = sum(rows, 'requests');
  const errors = sum(rows, 'errors');
  const costRows = rows.filter((r) => r.cost_usd != null);
  const cost = sum(costRows, 'cost_usd');
  const days = new Set(rows.map((r) => r.date)).size;
  const p95s = rows.map((r) => r.p95_ms).filter((v) => v != null);
  return {
    requests,
    errors,
    errorRate: requests ? errors / requests : null,
    // Mean of daily p95 values: an approximation, not a true p95 over the period.
    p95: p95s.length ? p95s.reduce((a, b) => a + b, 0) / p95s.length : null,
    cost,
    costPerDay: days ? cost / days : null,
    costPer1k: requests ? (cost / requests) * 1000 : null,
    days,
  };
}

export function filterRows(rows, { services, from, to } = {}) {
  return rows.filter(
    (r) => (!services?.length || services.includes(r.service)) && (!from || r.date >= from) && (!to || r.date <= to)
  );
}

const pctChange = (now, before) => (now == null || before == null || before === 0 ? null : (now - before) / before);

/**
 * Last 7 days ending at `to` vs the 7 days before. Comparing whole weeks keeps
 * the weekend traffic dip from reading as a change.
 */
export function weekOverWeek(rows, to) {
  const curFrom = addDays(to, -6);
  const prevTo = addDays(to, -7);
  const prevFrom = addDays(to, -13);
  const cur = aggregate(rows.filter((r) => r.date >= curFrom && r.date <= to));
  const prev = aggregate(rows.filter((r) => r.date >= prevFrom && r.date <= prevTo));
  return {
    current: { from: curFrom, to, ...cur },
    previous: { from: prevFrom, to: prevTo, ...prev },
    change: {
      errorRate: pctChange(cur.errorRate, prev.errorRate),
      p95: pctChange(cur.p95, prev.p95),
      costPerDay: pctChange(cur.costPerDay, prev.costPerDay),
      costPer1k: pctChange(cur.costPer1k, prev.costPer1k),
      requests: pctChange(cur.requests, prev.requests),
    },
    hasPrevious: prev.days > 0,
  };
}

// Alert thresholds, week over week.
export const THRESHOLDS = {
  errorRateRatio: 1.5, // error rate up 50%+
  errorRateFloor: 0.005, // ...and above 0.5%, so tiny services don't trip on noise
  p95Ratio: 1.3, // p95 up 30%+
  costPer1kRatio: 1.25, // unit cost up 25%+
  criticalErrorRate: 0.02,
  criticalP95Ratio: 2,
};

/** Earliest day from which every day stays above the baseline-derived limit. */
function onsetDate(daily, metric, limit) {
  let onset = null;
  for (let i = daily.length - 1; i >= 0; i--) {
    const v = daily[i][metric];
    if (v == null) continue;
    if (v > limit) onset = daily[i].date;
    else break;
  }
  return onset;
}

/** Things the page should point out on its own. */
export function detectAlerts(rows, services, to) {
  const alerts = [];
  for (const service of services) {
    const own = rows.filter((r) => r.service === service);
    const wow = weekOverWeek(own, to);
    if (!wow.hasPrevious || !wow.current.days) continue;
    const { current: c, previous: p } = wow;
    const reasons = [];
    let critical = false;

    if (c.errorRate >= THRESHOLDS.errorRateFloor && c.errorRate >= p.errorRate * THRESHOLDS.errorRateRatio) {
      reasons.push({ metric: 'errorRate', now: c.errorRate, before: p.errorRate });
      if (c.errorRate >= THRESHOLDS.criticalErrorRate) critical = true;
    }
    if (c.p95 != null && p.p95 != null && c.p95 >= p.p95 * THRESHOLDS.p95Ratio) {
      reasons.push({ metric: 'p95', now: c.p95, before: p.p95 });
      if (c.p95 >= p.p95 * THRESHOLDS.criticalP95Ratio) critical = true;
    }
    if (c.costPer1k != null && p.costPer1k != null && c.costPer1k >= p.costPer1k * THRESHOLDS.costPer1kRatio) {
      reasons.push({ metric: 'costPer1k', now: c.costPer1k, before: p.costPer1k });
    }
    if (!reasons.length) continue;

    // Baseline = the 14 days before the comparison weeks (or whatever exists).
    const daily = dailyByService(own).filter((d) => d.date <= to);
    const baseRows = own.filter((r) => r.date < p.from);
    const base = aggregate(baseRows.length ? baseRows : own.filter((r) => r.date <= p.to));
    const since = [
      reasons.some((r) => r.metric === 'errorRate') && onsetDate(daily, 'errorRate', base.errorRate * THRESHOLDS.errorRateRatio),
      reasons.some((r) => r.metric === 'p95') && onsetDate(daily, 'p95', base.p95 * THRESHOLDS.p95Ratio),
    ]
      .filter(Boolean)
      .sort()[0] ?? null;

    alerts.push({ service, severity: critical ? 'critical' : 'warning', since, reasons: reasons.map((r) => ({ ...r, now: round(r.now, 5), before: round(r.before, 5) })) });
  }
  return alerts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
}

/** One point per day for a single service's rows. */
export function dailyByService(rows) {
  return rows.map((r) => ({
    date: r.date,
    requests: r.requests,
    errorRate: r.requests ? r.errors / r.requests : null,
    p95: r.p95_ms,
    cost: r.cost_usd,
  }));
}

/** Everything the dashboard needs for one filter state. */
export function buildSummary(data, { services, from, to } = {}) {
  const selected = services?.length ? data.services.filter((s) => services.includes(s)) : data.services;
  const first = data.dates[0];
  const last = data.dates[data.dates.length - 1];
  const rangeFrom = from && from > first ? from : first;
  const rangeTo = to && to < last ? to : last;

  const inRange = filterRows(data.rows, { services: selected, from: rangeFrom, to: rangeTo });
  const forTrend = filterRows(data.rows, { services: selected, to: rangeTo }); // trend may look before `from`

  const table = selected.map((service) => {
    const own = inRange.filter((r) => r.service === service);
    const trend = weekOverWeek(forTrend.filter((r) => r.service === service), rangeTo);
    const a = aggregate(own);
    return {
      service,
      region: own[0]?.region ?? data.rows.find((r) => r.service === service)?.region ?? null,
      ...a,
      change: trend.change,
      daily: dailyByService(own),
    };
  });

  const wow = weekOverWeek(forTrend, rangeTo);
  const slowest = [...table]
    .map((t) => ({ service: t.service, ...weekOverWeek(forTrend.filter((r) => r.service === t.service), rangeTo) }))
    .filter((t) => t.current.p95 != null)
    .sort((a, b) => (b.change.p95 ?? -Infinity) - (a.change.p95 ?? -Infinity))[0];

  return {
    range: { from: rangeFrom, to: rangeTo, min: first, max: last },
    services: data.services,
    selected,
    totals: aggregate(inRange),
    kpis: {
      window: { current: { from: wow.current.from, to: wow.current.to }, previous: { from: wow.previous.from, to: wow.previous.to } },
      errorRate: { now: wow.current.errorRate, before: wow.previous.errorRate, change: wow.change.errorRate },
      latency: slowest
        ? { service: slowest.service, now: slowest.current.p95, before: slowest.previous.p95, change: slowest.change.p95 }
        : null,
      cost: {
        perDay: wow.current.costPerDay,
        perDayBefore: wow.previous.costPerDay,
        perDayChange: wow.change.costPerDay,
        per1k: wow.current.costPer1k,
        per1kChange: wow.change.costPer1k,
      },
    },
    alerts: detectAlerts(forTrend, selected, rangeTo),
    table,
    issueCount: data.issues.length,
  };
}

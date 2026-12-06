import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanData } from './clean.js';
import { aggregate, buildSummary, detectAlerts, weekOverWeek } from './metrics.js';

const data = cleanData(JSON.parse(readFileSync(new URL('../data/service-usage.json', import.meta.url))));

test('aggregate: error rate is errors ÷ requests, and null p95 is skipped', () => {
  const a = aggregate([
    { date: '2026-10-01', requests: 1000, errors: 10, p95_ms: 100, cost_usd: 2 },
    { date: '2026-10-02', requests: 3000, errors: 30, p95_ms: null, cost_usd: 6 },
  ]);
  assert.equal(a.errorRate, 0.01);
  assert.equal(a.p95, 100);
  assert.equal(a.costPer1k, 2);
});

test('week over week compares whole weeks', () => {
  const wow = weekOverWeek(data.rows, '2026-10-30');
  assert.equal(wow.current.from, '2026-10-24');
  assert.equal(wow.previous.from, '2026-10-17');
  assert.equal(wow.previous.to, '2026-10-23');
});

test('flags search as critical, starting Oct 21, and nothing else', () => {
  const alerts = detectAlerts(data.rows, data.services, '2026-10-30');
  assert.deepEqual(alerts.map((a) => a.service), ['search']);
  assert.equal(alerts[0].severity, 'critical');
  assert.equal(alerts[0].since, '2026-10-21');
  assert.deepEqual(alerts[0].reasons.map((r) => r.metric).sort(), ['errorRate', 'p95']);
});

test('no alerts before the regression started', () => {
  assert.deepEqual(detectAlerts(data.rows, data.services, '2026-10-18'), []);
});

test('summary respects the service and date filters', () => {
  const s = buildSummary(data, { services: ['ledger', 'reports'], from: '2026-10-10', to: '2026-10-20' });
  assert.deepEqual(s.selected, ['ledger', 'reports']);
  assert.deepEqual(s.table.map((t) => t.service), ['ledger', 'reports']);
  assert.ok(s.table.every((t) => t.daily.every((d) => d.date >= '2026-10-10' && d.date <= '2026-10-20')));
  assert.equal(s.alerts.length, 0);
});

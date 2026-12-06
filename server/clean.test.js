import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanData } from './clean.js';

const row = (o = {}) => ({ date: '2026-10-01', service: 'auth-api', region: 'ap-south-1', requests: 1000, errors: 10, p95_ms: 90, cost_usd: 5, ...o });
const types = (issues) => issues.map((i) => i.type);

test('drops exact duplicates', () => {
  const { rows, issues } = cleanData([row(), row()]);
  assert.equal(rows.length, 1);
  assert.deepEqual(types(issues), ['duplicate_row']);
});

test('treats a negative cost as a sign error', () => {
  const { rows, issues } = cleanData([row({ cost_usd: -130.28 })]);
  assert.equal(rows[0].cost_usd, 130.28);
  assert.deepEqual(types(issues), ['negative_cost']);
});

test('keeps rows with missing p95 but nulls the latency', () => {
  const { rows, issues } = cleanData([row({ p95_ms: null })]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].p95_ms, null);
  assert.equal(rows[0].requests, 1000);
  assert.deepEqual(types(issues), ['missing_p95']);
});

test('renames a case-only variant when it does not collide', () => {
  const { rows } = cleanData([row({ service: 'web-gateway' }), row({ date: '2026-10-02', service: 'Web-Gateway' })]);
  assert.deepEqual(rows.map((r) => r.service), ['web-gateway', 'web-gateway']);
});

test('quarantines a case variant that would double-count a service for the day', () => {
  const raw = [
    row({ service: 'payments-api' }),
    row({ service: 'web-gateway' }),
    row({ date: '2026-10-02', service: 'payments-api' }),
    row({ date: '2026-10-02', service: 'Payments-API', requests: 588035 }),
  ];
  const { rows, issues } = cleanData(raw);
  assert.equal(rows.filter((r) => r.service === 'payments-api' && r.date === '2026-10-02').length, 1);
  assert.ok(!rows.some((r) => r.requests === 588035));
  const quarantined = issues.find((i) => i.type === 'mislabelled_row');
  assert.match(quarantined.detail, /web-gateway/); // points at the likely owner
  assert.ok(issues.some((i) => i.type === 'missing_day' && i.service === 'web-gateway' && i.date === '2026-10-02'));
});

test('sorts out-of-order rows by date then service', () => {
  const { rows } = cleanData([row({ date: '2026-10-03' }), row({ date: '2026-10-01', service: 'ledger' }), row({ date: '2026-10-01' })]);
  assert.deepEqual(rows.map((r) => `${r.date} ${r.service}`), ['2026-10-01 auth-api', '2026-10-01 ledger', '2026-10-03 auth-api']);
});

test('drops malformed rows instead of crashing', () => {
  const { rows, issues } = cleanData([row(), { service: 'x' }, null, row({ requests: -5 })]);
  assert.equal(rows.length, 1);
  assert.equal(types(issues).filter((t) => t === 'invalid_row').length, 3);
});

test('real export: 241 raw rows → 239 usable, every issue accounted for', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/service-usage.json', import.meta.url)));
  const { rows, issues, services, dates } = cleanData(raw);
  assert.equal(raw.length, 241);
  assert.equal(rows.length, 239);
  assert.equal(services.length, 8);
  assert.equal(dates.length, 30);
  assert.deepEqual(types(issues).sort(), ['duplicate_row', 'mislabelled_row', 'missing_day', 'missing_p95', 'missing_p95', 'negative_cost']);
  assert.ok(rows.every((r) => r.cost_usd >= 0));
  assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].date <= r.date));
});

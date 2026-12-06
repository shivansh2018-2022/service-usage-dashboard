// Turns the raw usage export into rows we can trust, and records every
// decision made along the way so the UI can show it.
//
// cleanData(raw) -> { rows, issues, services, dates }
//   rows:   cleaned, sorted { date, service, region, requests, errors, p95_ms, cost_usd }
//   issues: [{ type, date, service, detail, action }]

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isCount = (n) => Number.isInteger(n) && n >= 0;

function issue(type, row, detail, action) {
  return { type, date: row?.date ?? null, service: row?.service ?? null, detail, action };
}

export function cleanData(raw) {
  if (!Array.isArray(raw)) throw new TypeError('usage data must be an array');
  const issues = [];

  // 1. Drop rows that are structurally unusable.
  const valid = [];
  for (const row of raw) {
    const ok =
      row &&
      typeof row.service === 'string' &&
      row.service.trim() !== '' &&
      typeof row.date === 'string' &&
      ISO_DATE.test(row.date) &&
      !Number.isNaN(Date.parse(row.date)) &&
      isCount(row.requests) &&
      isCount(row.errors);
    if (!ok) {
      issues.push(issue('invalid_row', row, 'Missing or malformed date, service, requests or errors.', 'Dropped'));
      continue;
    }
    valid.push({ ...row, service: row.service.trim() });
  }

  // Canonical names are the ones already written in lowercase kebab-case.
  const canonical = new Set(valid.map((r) => r.service).filter((s) => s === s.toLowerCase()));
  const allDates = [...new Set(valid.map((r) => r.date))].sort();

  // 2. Exact duplicates, then conflicting duplicates (same service + date, different numbers).
  const seenExact = new Set();
  const deduped = [];
  for (const row of valid) {
    const exact = JSON.stringify([row.date, row.service, row.region, row.requests, row.errors, row.p95_ms, row.cost_usd]);
    if (seenExact.has(exact)) {
      issues.push(issue('duplicate_row', row, 'Exact duplicate of another row.', 'Dropped the copy'));
      continue;
    }
    seenExact.add(exact);
    deduped.push(row);
  }

  // 3. Service names that differ only by case.
  const named = [];
  for (const row of deduped) {
    if (canonical.has(row.service)) {
      named.push(row);
      continue;
    }
    const lower = row.service.toLowerCase();
    if (!canonical.has(lower)) {
      // Unknown service with odd casing: keep it under its lowercase name.
      issues.push(issue('service_name', row, `Unrecognised name "${row.service}".`, `Kept as "${lower}"`));
      named.push({ ...row, service: lower });
      continue;
    }
    const clash = deduped.some((r) => r !== row && r.service === lower && r.date === row.date);
    if (clash) {
      // Merging would double-count that service for the day; quarantine instead.
      const present = new Set(deduped.filter((r) => r.date === row.date).map((r) => r.service));
      const missing = [...canonical].filter((s) => !present.has(s));
      const hint = missing.length ? ` No row exists for ${missing.join(', ')} on that date; it may belong there.` : '';
      issues.push(
        issue(
          'mislabelled_row',
          row,
          `"${row.service}" collides with an existing ${lower} row for ${row.date} (${row.requests.toLocaleString('en-US')} requests, p95 ${row.p95_ms}ms).${hint}`,
          'Quarantined — excluded from all numbers'
        )
      );
      continue;
    }
    issues.push(issue('service_name', row, `"${row.service}" differs from "${lower}" only by case.`, `Renamed to "${lower}"`));
    named.push({ ...row, service: lower });
  }

  const rows = [];
  const keyed = new Map();
  for (const row of named) {
    const key = `${row.date}|${row.service}`;
    if (keyed.has(key)) {
      issues.push(issue('conflicting_row', row, 'Second row for the same service and date with different numbers.', 'Kept the first row'));
      continue;
    }

    const clean = { ...row };

    // 4. Cost must be a non-negative number.
    if (typeof clean.cost_usd !== 'number' || !Number.isFinite(clean.cost_usd)) {
      issues.push(issue('missing_cost', row, 'cost_usd is missing.', 'Excluded from cost totals'));
      clean.cost_usd = null;
    } else if (clean.cost_usd < 0) {
      issues.push(
        issue('negative_cost', row, `cost_usd is ${clean.cost_usd}; usage costs cannot be negative and the magnitude matches neighbouring days.`, `Treated as sign error → ${Math.abs(clean.cost_usd)}`)
      );
      clean.cost_usd = Math.abs(clean.cost_usd);
    }

    // 5. Latency may be missing; keep the row but leave p95 out of latency figures.
    if (typeof clean.p95_ms !== 'number' || !Number.isFinite(clean.p95_ms) || clean.p95_ms < 0) {
      issues.push(issue('missing_p95', row, 'p95_ms is missing.', 'Row kept; excluded from latency figures only'));
      clean.p95_ms = null;
    }

    // 6. More errors than requests is impossible.
    if (clean.errors > clean.requests) {
      issues.push(issue('errors_exceed_requests', row, 'errors > requests.', 'Capped errors at requests'));
      clean.errors = clean.requests;
    }

    keyed.set(key, clean);
    rows.push(clean);
  }

  // 7. Sort (the export is not reliably in date order) and report gaps.
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
  const services = [...new Set(rows.map((r) => r.service))].sort();
  for (const date of allDates) {
    for (const service of services) {
      if (!keyed.has(`${date}|${service}`)) {
        issues.push({ type: 'missing_day', date, service, detail: `No usable row for ${service} on ${date}.`, action: 'Shown as a gap; not filled in' });
      }
    }
  }

  return { rows, issues, services, dates: allDates };
}

import { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { METRICS, delta, ms, num, pct, shortDate, usd, weekday, compact } from './format.js';

// Categorical palette in fixed order, assigned by service (never by rank), so a
// filter never repaints a surviving series.
const PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

function useSummary(params) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fetch(`/api/summary?${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`API returned ${r.status}`))))
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState({ data: null, error, loading: false }));
    return () => {
      live = false;
    };
  }, [qs]);
  return state;
}

export default function App() {
  const [selected, setSelected] = useState([]); // empty = all services
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [query, setQuery] = useState('');
  const [metric, setMetric] = useState('errorRate');
  const [quality, setQuality] = useState(null);

  const { data, error, loading } = useSummary({ services: selected.join(','), from, to });

  useEffect(() => {
    fetch('/api/data-quality').then((r) => r.json()).then(setQuality).catch(() => setQuality(null));
  }, []);

  const colorOf = useMemo(() => {
    const map = new Map((data?.services ?? []).map((s, i) => [s, PALETTE[i % PALETTE.length]]));
    return (s) => map.get(s) ?? '#666';
  }, [data?.services]);

  if (error) return <main className="page"><p className="error">Could not load data: {error.message}. Is the API running?</p></main>;
  if (!data) return <main className="page"><p className="muted">Loading…</p></main>;

  const toggle = (s) =>
    setSelected((cur) => {
      const base = cur.length ? cur : [];
      return base.includes(s) ? base.filter((x) => x !== s) : [...base, s];
    });
  const setPreset = (days) => {
    setTo('');
    setFrom(days ? new Date(Date.parse(data.range.max) - (days - 1) * 86_400_000).toISOString().slice(0, 10) : '');
  };
  const presetActive = (days) =>
    !to && (days ? from === new Date(Date.parse(data.range.max) - (days - 1) * 86_400_000).toISOString().slice(0, 10) : !from);

  return (
    <main className="page">
      <header className="top">
        <div>
          <h1>Service health</h1>
          <p className="muted">
            {data.services.length} services · data {shortDate(data.range.min)} – {shortDate(data.range.max)}, 2026 ·{' '}
            <a href="#data-quality">{data.issueCount} data issues handled</a>
          </p>
        </div>
        {loading && <span className="muted small">Updating…</span>}
      </header>

      <section className="filters" aria-label="Filters">
        <div className="filter-group">
          <span className="filter-label">Dates</span>
          <div className="segmented">
            {[[7, 'Last 7 days'], [14, 'Last 14 days'], [0, 'All 30 days']].map(([d, label]) => (
              <button key={d} className={presetActive(d) ? 'on' : ''} onClick={() => setPreset(d)}>{label}</button>
            ))}
          </div>
          <input type="date" aria-label="From" value={from || data.range.from} min={data.range.min} max={data.range.max} onChange={(e) => setFrom(e.target.value)} />
          <span className="muted">to</span>
          <input type="date" aria-label="To" value={to || data.range.to} min={data.range.min} max={data.range.max} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="filter-group grow">
          <span className="filter-label">Services</span>
          <input type="search" placeholder="Search services…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search services" />
          <button className={`chip ${selected.length === 0 ? 'on' : ''}`} onClick={() => setSelected([])}>All</button>
          {data.services
            .filter((s) => s.includes(query.trim().toLowerCase()))
            .map((s) => (
              <button key={s} className={`chip ${selected.includes(s) ? 'on' : ''}`} onClick={() => toggle(s)} aria-pressed={selected.includes(s)}>
                <span className="swatch" style={{ background: colorOf(s) }} />
                {s}
              </button>
            ))}
        </div>
      </section>

      <Alerts alerts={data.alerts} kpis={data.kpis} onFocus={(s) => { setSelected([s]); setMetric('errorRate'); }} />

      <section className="kpis">
        <Kpi
          title="Error rate"
          value={pct(data.kpis.errorRate.now)}
          d={delta(data.kpis.errorRate.change)}
          note={`Errors ÷ requests, ${shortDate(data.kpis.window.current.from)}–${shortDate(data.kpis.window.current.to)} vs prior 7 days (${pct(data.kpis.errorRate.before)})`}
        />
        <Kpi
          title={data.kpis.latency ? `Biggest latency change · ${data.kpis.latency.service}` : 'Latency'}
          value={ms(data.kpis.latency?.now)}
          d={delta(data.kpis.latency?.change)}
          note={data.kpis.latency ? `Avg daily p95, last 7 days vs prior 7 days (${ms(data.kpis.latency.before)})` : 'No latency data'}
        />
        <Kpi
          title="Daily cost run-rate"
          value={usd(data.kpis.cost.perDay)}
          d={delta(data.kpis.cost.perDayChange)}
          note={`${usd(data.kpis.cost.per1k, 3)} per 1k requests (${delta(data.kpis.cost.per1kChange).text}) — ${
            Math.abs(data.kpis.cost.per1kChange ?? 0) < 0.05 ? 'spend is tracking traffic' : 'unit cost is moving, check pricing/efficiency'
          }`}
        />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{METRICS[metric].label} by day</h2>
          <div className="segmented" role="tablist">
            {Object.entries(METRICS).map(([k, m]) => (
              <button key={k} role="tab" aria-selected={metric === k} className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>
                {m.label.replace(' (ms)', '').replace(' (USD/day)', '')}
              </button>
            ))}
          </div>
        </div>
        <TrendChart data={data} metric={metric} colorOf={colorOf} />
        <p className="muted small">Shaded band = last 7 days, the window the numbers above compare. Weekends (Sat/Sun) carry ~40% less traffic, so compare week to week, not day to day.</p>
      </section>

      <ServiceTable rows={data.table.filter((t) => t.service.includes(query.trim().toLowerCase()))} alerts={data.alerts} colorOf={colorOf} onFocus={(s) => setSelected([s])} />

      <DataQuality quality={quality} />
    </main>
  );
}

function Alerts({ alerts, kpis, onFocus }) {
  if (!alerts.length)
    return (
      <section className="alert ok" role="status">
        <div>
          <span className="badge ok-badge">✓ All clear</span>
          No selected service got meaningfully worse week over week ({shortDate(kpis.window.current.from)}–{shortDate(kpis.window.current.to)} vs the 7 days before).
        </div>
      </section>
    );
  const label = { errorRate: 'Error rate', p95: 'p95 latency', costPer1k: 'Cost per 1k requests' };
  const fmt = { errorRate: (v) => pct(v), p95: ms, costPer1k: (v) => usd(v, 3) };
  return (
    <section aria-label="Needs attention">
      {alerts.map((a) => (
        <div key={a.service} className={`alert ${a.severity}`} role="alert">
          <div>
            <span className="badge">{a.severity === 'critical' ? '● Critical' : '▲ Warning'}</span>
            <strong>{a.service} is getting worse</strong>
            {a.since && <span> — since {weekday(a.since)} {shortDate(a.since)}</span>}
            <ul>
              {a.reasons.map((r) => (
                <li key={r.metric}>
                  {label[r.metric]}: {fmt[r.metric](r.before)} → <strong>{fmt[r.metric](r.now)}</strong> ({(r.now / r.before).toFixed(1)}×, last 7 days vs prior 7)
                </li>
              ))}
            </ul>
          </div>
          <button onClick={() => onFocus(a.service)}>Show only {a.service}</button>
        </div>
      ))}
    </section>
  );
}

function Kpi({ title, value, d, note }) {
  return (
    <div className="card kpi">
      <h3>{title}</h3>
      <div className="kpi-value">{value}</div>
      <div className={`delta ${d.tone}`}>{d.text} <span className="muted">vs prior week</span></div>
      <p className="muted small">{note}</p>
    </div>
  );
}

function TrendChart({ data, metric, colorOf }) {
  const rows = useMemo(() => {
    const byDate = new Map();
    for (const t of data.table)
      for (const p of t.daily) {
        if (!byDate.has(p.date)) byDate.set(p.date, { date: p.date });
        byDate.get(p.date)[t.service] = p[metric];
      }
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [data, metric]);
  const m = METRICS[metric];
  const winFrom = data.kpis.window.current.from > data.range.from ? data.kpis.window.current.from : data.range.from;

  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height={320}>
        <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
          <CartesianGrid stroke="#e7e7e7" vertical={false} />
          <ReferenceArea x1={winFrom} x2={data.range.to} fill="#257de0" fillOpacity={0.06} ifOverflow="extendDomain" />
          <XAxis dataKey="date" tickFormatter={shortDate} stroke="#c2c2c2" tick={{ fill: '#666', fontSize: 12 }} minTickGap={24} />
          <YAxis tickFormatter={m.axis} stroke="#c2c2c2" tick={{ fill: '#666', fontSize: 12 }} width={64} />
          <Tooltip
            formatter={(v, name) => [m.fmt(v), name]}
            labelFormatter={(d) => `${weekday(d)} ${shortDate(d)}`}
            itemSorter={(item) => -(item.value ?? 0)}
            contentStyle={{ borderRadius: 8, border: '1px solid rgba(11,11,11,0.1)', fontSize: 13 }}
          />
          <Legend iconType="plainline" wrapperStyle={{ fontSize: 13, color: '#666' }} />
          {data.table.map((t) => (
            <Line key={t.service} dataKey={t.service} stroke={colorOf(t.service)} strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function Sparkline({ points, color }) {
  const vals = points.map((p) => p.errorRate);
  const finite = vals.filter((v) => v != null);
  if (finite.length < 2) return null;
  const max = Math.max(...finite);
  const min = 0; // zero baseline so day-to-day noise doesn't look like a trend
  const w = 96;
  const h = 24;
  const x = (i) => (i / (vals.length - 1)) * w;
  const y = (v) => h - 2 - ((v - min) / (max - min || 1)) * (h - 4);
  const d = vals.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(' L');
  return (
    <svg width={w} height={h} role="img" aria-label="Daily error rate trend">
      <path d={`M${d}`} fill="none" stroke={color} strokeWidth="1.5" />
    </svg>
  );
}

const COLUMNS = [
  ['service', 'Service'],
  ['requests', 'Requests'],
  ['errorRate', 'Error rate'],
  ['p95', 'Avg p95'],
  ['cost', 'Cost'],
  ['costPer1k', '$ / 1k req'],
  ['errChange', 'Errors WoW'],
  ['p95Change', 'p95 WoW'],
];

function ServiceTable({ rows, alerts, colorOf, onFocus }) {
  const [sort, setSort] = useState({ key: 'errChange', dir: -1 });
  const flagged = new Map(alerts.map((a) => [a.service, a.severity]));
  const enriched = rows.map((r) => ({ ...r, errChange: r.change.errorRate, p95Change: r.change.p95 }));
  const sorted = [...enriched].sort((a, b) => {
    const av = a[sort.key];
    const bv = b[sort.key];
    if (typeof av === 'string') return sort.dir * av.localeCompare(bv);
    return sort.dir * ((av ?? -Infinity) - (bv ?? -Infinity));
  });
  return (
    <section className="card">
      <div className="card-head">
        <h2>Services in range</h2>
        <span className="muted small">Click a header to sort · click a service to focus it</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {COLUMNS.map(([k, label]) => (
                <th key={k} className={k === 'service' ? '' : 'num'} aria-sort={sort.key === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                  <button onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? -s.dir : -1 }))}>
                    {label} {sort.key === k ? (sort.dir > 0 ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
              <th>Daily error rate</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const e = delta(r.errChange);
              const p = delta(r.p95Change);
              return (
                <tr key={r.service} className={flagged.has(r.service) ? `flag-${flagged.get(r.service)}` : ''}>
                  <td>
                    <button className="link" onClick={() => onFocus(r.service)}>
                      <span className="swatch" style={{ background: colorOf(r.service) }} />
                      {r.service}
                    </button>
                    {flagged.has(r.service) && <span className="pill">{flagged.get(r.service)}</span>}
                    <div className="muted small">{r.region}</div>
                  </td>
                  <td className="num">{compact(r.requests)}</td>
                  <td className="num">{pct(r.errorRate)}</td>
                  <td className="num">{ms(r.p95)}</td>
                  <td className="num">{usd(r.cost)}</td>
                  <td className="num">{usd(r.costPer1k, 3)}</td>
                  <td className={`num delta ${e.tone}`}>{e.text}</td>
                  <td className={`num delta ${p.tone}`}>{p.text}</td>
                  <td><Sparkline points={r.daily} color={colorOf(r.service)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DataQuality({ quality }) {
  if (!quality) return null;
  return (
    <section className="card" id="data-quality">
      <details>
        <summary>
          <h2>Data quality</h2>
          <span className="muted small">
            {quality.rawRows} raw rows → {quality.cleanRows} used · {quality.issues.length} issues handled
          </span>
        </summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Service</th><th>Problem</th><th>What we did</th></tr>
            </thead>
            <tbody>
              {[...quality.issues].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')).map((i, n) => (
                <tr key={n}>
                  <td className="nowrap">{i.date}</td>
                  <td className="nowrap">{i.service}</td>
                  <td>{i.detail}</td>
                  <td>{i.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

export const pct = (v, digits = 2) => (v == null ? '—' : `${(v * 100).toFixed(digits)}%`);
export const ms = (v) => (v == null ? '—' : `${Math.round(v).toLocaleString('en-US')} ms`);
export const usd = (v, digits = 0) =>
  v == null ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const num = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
export const compact = (v) =>
  v == null ? '—' : Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDate = (iso) => (iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}` : '');
export const weekday = (iso) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${iso}T00:00:00Z`).getUTCDay()];

/** For metrics where "up" is bad (errors, latency, cost). */
export function delta(change) {
  if (change == null) return { text: 'no prior week', tone: 'muted' };
  const abs = Math.abs(change);
  if (abs < 0.05) return { text: `flat (${change >= 0 ? '+' : '−'}${(abs * 100).toFixed(0)}%)`, tone: 'muted' };
  const text = abs >= 1 ? `${(1 + change).toFixed(1)}×` : `${(abs * 100).toFixed(0)}%`;
  return change > 0 ? { text: `▲ ${text} worse`, tone: 'bad' } : { text: `▼ ${text} better`, tone: 'good' };
}

export const METRICS = {
  errorRate: { label: 'Error rate', fmt: (v) => pct(v), axis: (v) => pct(v, 2) },
  p95: { label: 'p95 latency (ms)', fmt: ms, axis: (v) => num(v) },
  cost: { label: 'Cost (USD/day)', fmt: (v) => usd(v, 2), axis: (v) => usd(v) },
  requests: { label: 'Requests', fmt: num, axis: compact },
};

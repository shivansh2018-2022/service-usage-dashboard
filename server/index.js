import express from 'express';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { cleanData } from './clean.js';
import { buildSummary, filterRows } from './metrics.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const raw = JSON.parse(readFileSync(path.join(root, 'data', 'service-usage.json'), 'utf8'));

// Clean once at startup; the data is static.
const data = cleanData(raw);
console.log(`Loaded ${raw.length} raw rows → ${data.rows.length} clean rows, ${data.issues.length} data issues handled.`);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function parseQuery(q) {
  const services = typeof q.services === 'string' && q.services ? q.services.split(',').map((s) => s.trim()) : undefined;
  const from = DATE.test(q.from ?? '') ? q.from : undefined;
  const to = DATE.test(q.to ?? '') ? q.to : undefined;
  return { services, from, to };
}

export const app = express();

app.get('/api/summary', (req, res) => res.json(buildSummary(data, parseQuery(req.query))));
app.get('/api/usage', (req, res) => res.json(filterRows(data.rows, parseQuery(req.query))));
app.get('/api/data-quality', (_req, res) =>
  res.json({ rawRows: raw.length, cleanRows: data.rows.length, issues: data.issues })
);

const dist = path.join(root, 'client', 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Dashboard running at http://localhost:${port}`));

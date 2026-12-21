import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHistogram } from 'node:perf_hooks';

const [port, seconds, rate, width] = process.argv.slice(2).map(Number);
if (![18421, 18422].includes(port) || !(seconds > 0 && seconds <= 86400)
    || !(rate >= 0 && rate <= 500) || ![1, 8, 32].includes(width)) throw Error('profile');
const agent = new http.Agent({ keepAlive: true, maxSockets: 32 });
const endToEnd = createHistogram();
const scheduleLag = createHistogram();
const handler = createHistogram();
let errors = 0;
let dropped = 0;
let sent = 0;
let inflight = 0;
function record(hist, ms) {
  hist.record(Math.max(1, Math.round(ms * 1000)));
}

function readStatus() {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path: '/api/status', agent }, response => {
      let body = '';
      response.on('error', reject);
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => {
        try {
          const report = JSON.parse(body);
          if (response.statusCode !== 200 || !report.success || report.data.status !== 'operational'
            || report.data.stale !== false) throw Error('invalid status');
          resolve(Number(response.headers['server-timing'].split('=')[1]));
        } catch (failure) { reject(failure); }
      });
    });
    request.on('error', reject);
    request.setTimeout(2000, () => request.destroy(Error('timeout')));
  });
}

async function sample(due) {
  sent++;
  inflight++;
  const start = performance.now();
  record(scheduleLag, start - due);
  try {
    record(handler, await readStatus());
    record(endToEnd, performance.now() - start);
  } catch (failure) {
    if (++errors === 1) console.error(failure.message);
  } finally { inflight--; }
}

function percentiles(hist) {
  return [50, 95, 99].map(p => hist.percentile(p) / 1000);
}

function emit() {
  console.log(JSON.stringify({ elapsed: (performance.now() - start) / 1000, sent, errors, dropped,
    ok: endToEnd.count, ms: percentiles(endToEnd), lag: percentiles(scheduleLag),
    handler: percentiles(handler) }));
}

async function paced() {
  for (let index = 0; index < seconds * rate; index++) {
    const due = start + index * 1000 / rate;
    const delay = due - performance.now();
    if (delay > 0) await sleep(Math.ceil(delay));
    if (inflight >= 32 || performance.now() - due > 100) dropped++;
    else void sample(due);
  }
  while (inflight > 0 || performance.now() < finish) await sleep(1);
}

async function stress() {
  while (performance.now() < finish) await sample(performance.now());
}

const start = performance.now();
const finish = start + seconds * 1000;
const ticker = setInterval(emit, 60_000);
try {
  if (rate) await paced();
  else await Promise.all(Array.from({ length: width }, stress));
} finally {
  clearInterval(ticker);
  agent.destroy();
}
emit();

import http from 'node:http';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';
import { config, productionConfigProblems } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { processOutbox, adapters } from './services/outbox.js';
import { runReminders, syncExpiryDeadlines } from './services/deadlines.js';
import { runDailyJobs } from './services/jobs.js';
import { processAiQueue, recoverStuckAiRuns } from './extract/ai.js';
import { recheckBidsUsingDoc } from './services/bids.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const MULTIPART_LIMITED = /^\/(clients\/\d+\/documents|documents\/\d+\/edit|clients\/import|bids\/new|bids\/\d+\/(versions|attachments))\/?$/;

/** Static files: an exact-name whitelist built at startup (no path handling, no traversal). */
function loadStatic() {
  const files = new Map();
  for (const name of readdirSync(PUBLIC_DIR)) {
    const full = join(PUBLIC_DIR, name);
    if (statSync(full).isFile()) files.set(name, { body: readFileSync(full), type: TYPES[extname(name)] || 'application/octet-stream' });
  }
  return files;
}

function sendPlain(res, status, text) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end(text);
}

export function clientIp(req) {
  if (config.trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff.slice(0, 64);
  }
  return req.socket?.remoteAddress || '';
}

export function createServer(handle) {
  const statics = loadStatic();
  const server = http.createServer((req, res) => {
    try {
      const path = (req.url || '/').split('?')[0];
      if (req.method === 'GET' || req.method === 'HEAD') {
        const name = path === '/favicon.ico' || path === '/favicon.svg' ? 'favicon.svg' : path.startsWith('/static/') ? path.slice(8) : null;
        if (name !== null) {
          const f = statics.get(name);
          if (!f) return sendPlain(res, 404, 'Not found');
          res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': 'public, max-age=600', 'X-Content-Type-Options': 'nosniff' });
          return res.end(req.method === 'HEAD' ? undefined : f.body);
        }
      }
      const multipart = String(req.headers['content-type'] || '').toLowerCase().startsWith('multipart/form-data');
      const limit = multipart && MULTIPART_LIMITED.test(path) ? config.maxUploadBytes + 64 * 1024 : config.maxFormBytes;
      if (Number(req.headers['content-length'] || 0) > limit) {
        sendPlain(res, 413, 'This upload is too large.');
        return req.destroy();
      }
      const chunks = [];
      let size = 0;
      let aborted = false;
      req.on('data', (c) => {
        if (aborted) return;
        size += c.length;
        if (size > limit) {
          aborted = true;
          sendPlain(res, 413, 'This upload is too large.');
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('error', () => {
        aborted = true;
      });
      req.on('end', async () => {
        if (aborted) return;
        try {
          const out = await handle({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks), ip: clientIp(req) });
          const headers = { ...out.headers };
          if (out.cookies?.length) headers['Set-Cookie'] = out.cookies;
          res.writeHead(out.status, headers);
          res.end(req.method === 'HEAD' ? undefined : out.body);
        } catch (e) {
          console.error('[nivida] request failed', e);
          sendPlain(res, 500, 'Something went wrong. Please try again.');
        }
      });
    } catch (e) {
      console.error('[nivida] request failed', e);
      sendPlain(res, 500, 'Something went wrong. Please try again.');
    }
  });
  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    else socket.destroy();
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000; // big PDFs take a few seconds to read
  return server;
}

/** Background jobs: outbox every minute, reminders hourly, billing/housekeeping daily. Each is idempotent. */
export function startJobs(db) {
  const ad = adapters();
  let sending = false;
  const outbox = setInterval(async () => {
    if (sending) return;
    sending = true;
    try {
      await processOutbox(db, ad);
    } catch (e) {
      console.error('[nivida] outbox failed', e);
    } finally {
      sending = false;
    }
  }, 60_000);
  const hourly = () => {
    try {
      for (const f of db.prepare('SELECT id FROM firms').all()) syncExpiryDeadlines(db, f.id);
      runReminders(db);
      runDailyJobs(db);
    } catch (e) {
      console.error('[nivida] jobs failed', e);
    }
  };
  hourly();
  const timer = setInterval(hourly, 60 * 60_000);
  // Optional AI pass over buyer-added terms (only when AI_ATC_ENABLED=1).
  try {
    const requeued = recoverStuckAiRuns(db);
    if (requeued) console.log(`[nivida] re-queued ${requeued} AI pass(es) interrupted by a restart`);
  } catch (e) {
    console.error('[nivida] could not re-queue interrupted AI passes', e);
  }
  const ai = setInterval(() => processAiQueue(db, { onDone: (id) => recheckBidsUsingDoc(db, id) }).catch((e) => console.error('[nivida] AI pass failed', e)), 2 * 60_000);
  outbox.unref();
  timer.unref();
  ai.unref();
  return () => {
    clearInterval(outbox);
    clearInterval(timer);
    clearInterval(ai);
  };
}

export function startServer({ port = config.port, host = config.host, dbPath = config.dbPath } = {}) {
  const db = openDb(dbPath);
  const server = createServer(createApp(db));
  const stopJobs = startJobs(db);
  const shutdown = () => {
    stopJobs();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  server.on('error', (e) => {
    console.error(`[nivida] Cannot listen on ${host}:${port}: ${e.code === 'EADDRINUSE' ? 'the port is already in use' : e.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => console.log(`Nivida running at http://${host}:${port}${config.demo ? ' (DEMO mode: OTPs shown on screen, nothing is sent)' : ''}`));
  return { server, db };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = config.demo ? [] : productionConfigProblems();
  if (problems.length) {
    const list = problems.map((p) => `  - ${p}`).join('\n');
    if (process.env.NIVIDA_ALLOW_INCOMPLETE_CONFIG === '1') console.warn(`[nivida] Running with incomplete settings (NIVIDA_ALLOW_INCOMPLETE_CONFIG=1). Do not onboard real clients:\n${list}`);
    else {
      console.error(`[nivida] Not starting: fix these settings first (see GO-LIVE.md):\n${list}\nFor a local trial use: npm run demo`);
      process.exit(78);
    }
  }
  startServer();
}

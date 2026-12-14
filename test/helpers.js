import './env.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

export const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

export function makeApp() {
  const db = openDb(':memory:');
  const handle = createApp(db);
  return { db, handle };
}

/** A tiny cookie-keeping client for in-process requests (no network ports needed). */
export class Browser {
  constructor(handle, ip = '10.0.0.1') {
    this.handle = handle;
    this.cookies = new Map();
    this.ip = ip;
    this.csrf = null;
    this.last = null;
  }
  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  store(res) {
    for (const c of res.cookies || []) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (attrs.some((a) => /max-age=0/i.test(a)) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  async request(method, url, { body = null, headers = {} } = {}) {
    const res = await this.handle({ method, url, headers: { host: 'localhost:3000', cookie: this.cookieHeader(), ...headers }, body: body || Buffer.alloc(0), ip: this.ip });
    this.store(res);
    const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body ?? '');
    const m = text.match(/name="_csrf" value="([^"]+)"/);
    if (m) this.csrf = m[1];
    this.last = { ...res, text };
    return this.last;
  }
  async get(url, { follow = true } = {}) {
    let res = await this.request('GET', url);
    let n = 0;
    while (follow && res.status === 303 && n++ < 5) res = await this.request('GET', res.headers.Location);
    return res;
  }
  async ensureCsrf(url = '/login') {
    if (!this.csrf) await this.get(url);
    return this.csrf;
  }
  async post(url, form = {}, { follow = true } = {}) {
    await this.ensureCsrf();
    // Encode like a browser: every key is sent exactly as the form names it, and an array value repeats
    // that key once per value (a <select multiple> or rows of inputs). Use the form's real field name,
    // e.g. 'client_ids[]', so tests exercise the same encoding a browser sends.
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ _csrf: this.csrf, ...form })) {
      if (Array.isArray(v)) for (const x of v) params.append(k, String(x));
      else if (v !== undefined && v !== null) params.append(k, String(v));
    }
    let res = await this.request('POST', url, { body: Buffer.from(params.toString()), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:3000' } });
    let n = 0;
    while (follow && res.status === 303 && n++ < 5) res = await this.request('GET', res.headers.Location);
    return res;
  }
  async upload(url, fields = {}, files = {}, { follow = true } = {}) {
    await this.ensureCsrf();
    const boundary = '----nividatest' + Math.random().toString(16).slice(2);
    const parts = [];
    for (const [k, v] of Object.entries({ _csrf: this.csrf, ...fields })) {
      for (const x of [].concat(v)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${x}\r\n`));
    }
    for (const [k, f] of Object.entries(files)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"; filename="${f.name}"\r\nContent-Type: ${f.type || 'application/octet-stream'}\r\n\r\n`));
      parts.push(f.data);
      parts.push(Buffer.from('\r\n'));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    let res = await this.request('POST', url, { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, origin: 'http://localhost:3000' } });
    let n = 0;
    while (follow && res.status === 303 && n++ < 5) res = await this.request('GET', res.headers.Location);
    return res;
  }
}

export async function signup(handle, { firm = 'Shah GeM Consultants', email = 'owner@shahgem.in', password = 'correct-horse-77' } = {}) {
  const b = new Browser(handle);
  await b.get('/signup');
  const res = await b.post('/signup', { firm_name: firm, name: 'Rakesh Shah', email, phone: '9876543210', password, agree: '1' });
  if (!/Dashboard/.test(res.text)) throw new Error(`signup failed: ${res.status} ${res.text.slice(0, 500)}`);
  return b;
}

/** Give a client consent the way a seller would: open the link, ask for an OTP, read it from the outbox, confirm. */
export async function giveConsent(db, handle, ownerBrowser, clientId, choices = { vault: '1' }) {
  const res = await ownerBrowser.post(`/clients/${clientId}/consent`, { phone: '9812345678' });
  const link = res.text.match(/\/consent\/([A-Za-z0-9_-]{20,64})/)[1];
  const seller = new Browser(handle, '10.9.9.9');
  await seller.get(`/consent/${link}`);
  await seller.post(`/consent/${link}/otp`);
  const msg = db.prepare("SELECT payload FROM outbox WHERE template = 'consent_otp' ORDER BY id DESC LIMIT 1").get();
  const otp = JSON.parse(msg.payload).otp;
  const done = await seller.post(`/consent/${link}/confirm`, { otp, ...choices });
  const manage = done.text.match(/\/consent\/manage\/([A-Za-z0-9_-]+)/)?.[1];
  return { seller, manage, done };
}

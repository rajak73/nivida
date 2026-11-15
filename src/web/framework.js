// Small async web framework: routing, cookies, sessions, CSRF, flash, body parsing, security headers.
import { config } from '../config.js';
import { parseMultipart, MultipartError } from '../lib/multipart.js';
import { createSession, loadSession, destroySession, randomToken, safeEqual } from '../lib/auth.js';
import { AppError } from '../services/errors.js';
import { loadActor } from '../services/accounts.js';

export const COOKIE_PREFIX = config.secureCookies ? '__Host-' : '';
export const SESSION_COOKIE = `${COOKIE_PREFIX}nv_sess`;
export const CSRF_COOKIE = `${COOKIE_PREFIX}nv_csrf`;
export const FLASH_COOKIE = `${COOKIE_PREFIX}nv_flash`;
export const REF_COOKIE = `${COOKIE_PREFIX}nv_ref`;

export const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; frame-src 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = '';
    }
  }
  return out;
}

export function cookieStr(name, value, { maxAge, httpOnly = true } = {}) {
  let s = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax`;
  if (httpOnly) s += '; HttpOnly';
  if (maxAge !== undefined) s += `; Max-Age=${maxAge}`;
  if (config.secureCookies) s += '; Secure';
  return s;
}

/** Only local redirects ("/bids/5"), never "//evil.com" or absolute URLs. */
export function safeLocal(path, fallback = '/') {
  const p = String(path || '');
  if (!p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\')) return fallback;
  try {
    const u = new URL(p, 'http://x.invalid');
    if (u.origin !== 'http://x.invalid') return fallback;
    const out = u.pathname + u.search + u.hash;
    return out.startsWith('//') ? fallback : out;
  } catch {
    return fallback;
  }
}

const hostOnly = (h) => String(h || '').toLowerCase().replace(/:(80|443)$/, '');
function sameOrigin(headers) {
  const o = headers.origin;
  if (!o) {
    // No Origin header (old browsers, some same-origin form posts): fall back to Referer.
    const ref = headers.referer;
    if (!ref) return true; // CSRF token still required
    try {
      return hostOnly(new URL(ref).host) === hostOnly(config.trustProxy && headers['x-forwarded-host'] ? headers['x-forwarded-host'] : headers.host);
    } catch {
      return false;
    }
  }
  let origin;
  try {
    origin = new URL(o);
  } catch {
    return false;
  }
  if (config.publicUrl) {
    try {
      if (origin.origin === new URL(config.publicUrl).origin) return true;
    } catch {
      /* ignore */
    }
  }
  const host = config.trustProxy && headers['x-forwarded-host'] ? String(headers['x-forwarded-host']).split(',')[0].trim() : headers.host;
  return hostOnly(origin.host) === hostOnly(host);
}

export class Router {
  constructor() {
    this.routes = [];
  }
  add(method, pattern, opts, handler) {
    if (typeof opts === 'function') [handler, opts] = [opts, {}];
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/\./g, '\\.').replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)'))}/?$`);
    this.routes.push({ method, re, keys, opts, handler });
  }
  get(p, o, h) {
    this.add('GET', p, o, h);
  }
  post(p, o, h) {
    this.add('POST', p, o, h);
  }
  match(method, path) {
    let methodMismatch = false;
    for (const r of this.routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) {
        methodMismatch = true;
        continue;
      }
      const params = {};
      r.keys.forEach((k, i) => {
        try {
          params[k] = decodeURIComponent(m[i + 1]);
        } catch {
          params[k] = m[i + 1];
        }
      });
      return { route: r, params };
    }
    return methodMismatch ? { methodMismatch: true } : null;
  }
}

/**
 * Build the request handler.
 * deps.render(ctx, {title, body, status}) -> html string; deps.errorPage(ctx, err) -> {status, body}.
 * Route opts: { auth: 'firm' | 'owner' | 'admin' | 'any', multipart: true, csrf: false }.
 */
export function createHandler(db, router, deps) {
  return async function handle(req) {
    const url = new URL(req.url || '/', 'http://local.invalid');
    const cookies = parseCookies(req.headers.cookie);
    const ctx = {
      db,
      req: { method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, ip: req.ip || '', url: req.url },
      cookies,
      form: {},
      files: [],
      setCookies: [],
      headers: {},
      session: null,
      actor: null,
      flash: null,
      origin: config.publicUrl || `http://${req.headers.host || `localhost:${config.port}`}`,
    };

    // Session
    const token = cookies[SESSION_COOKIE];
    if (token) {
      const s = loadSession(db, token);
      if (s) {
        const actor = loadActor(db, s.user_id);
        if (actor) {
          ctx.session = s;
          ctx.actor = actor;
        } else destroySession(db, token);
      }
      if (!ctx.session) ctx.setCookies.push(cookieStr(SESSION_COOKIE, '', { maxAge: 0 }));
    }
    // Pre-login CSRF token (double submit) for anonymous forms.
    let anonCsrf = cookies[CSRF_COOKIE];
    if (!ctx.session && !anonCsrf) {
      anonCsrf = randomToken(18);
      ctx.setCookies.push(cookieStr(CSRF_COOKIE, anonCsrf, { maxAge: 86400 }));
    }
    ctx.csrf = ctx.session ? ctx.session.csrf : anonCsrf;
    ctx.lang = ctx.actor?.user?.lang || (cookies.nv_lang === 'hi' ? 'hi' : 'en');

    // Flash
    if (ctx.session?.flash) {
      try {
        ctx.flash = JSON.parse(ctx.session.flash);
      } catch {
        /* ignore */
      }
      db.prepare('UPDATE sessions SET flash = NULL WHERE token_hash = ?').run(ctx.session.token_hash);
    } else if (cookies[FLASH_COOKIE]) {
      try {
        ctx.flash = JSON.parse(cookies[FLASH_COOKIE]);
      } catch {
        /* ignore */
      }
      ctx.setCookies.push(cookieStr(FLASH_COOKIE, '', { maxAge: 0 }));
    }

    // Helpers available to handlers
    ctx.setFlash = (type, text) => {
      const v = JSON.stringify({ type, text: String(text).slice(0, 500) });
      if (ctx.session) db.prepare('UPDATE sessions SET flash = ? WHERE token_hash = ?').run(v, ctx.session.token_hash);
      else ctx.setCookies.push(cookieStr(FLASH_COOKIE, v, { maxAge: 60 }));
    };
    ctx.redirect = (location, flash) => {
      if (flash) ctx.setFlash(flash[0], flash[1]);
      return { status: 303, headers: { Location: safeLocal(location, '/') } };
    };
    ctx.ok = (location, text) => ctx.redirect(location, ['ok', text]);
    ctx.fail = (location, text) => ctx.redirect(location, ['error', text]);
    ctx.page = (title, body, { status = 200, bare = false, brand = null } = {}) => ({ status, body: deps.render(ctx, { title, body, bare, brand }) });
    ctx.back = (fallback) => {
      const ref = req.headers.referer;
      if (!ref) return fallback;
      try {
        const u = new URL(ref);
        if (hostOnly(u.host) !== hostOnly(req.headers.host)) return fallback;
        return safeLocal(u.pathname + u.search, fallback);
      } catch {
        return fallback;
      }
    };
    ctx.login = (userId, next) => {
      if (token) destroySession(db, token);
      const t = createSession(db, userId);
      ctx.setCookies.push(cookieStr(SESSION_COOKIE, t, { maxAge: config.sessionDays * 86400 }));
      ctx.session = loadSession(db, t);
      ctx.actor = loadActor(db, userId);
      return ctx.redirect(next || deps.homeFor(ctx.actor));
    };
    ctx.logout = () => {
      if (token) destroySession(db, token);
      ctx.setCookies.push(cookieStr(SESSION_COOKIE, '', { maxAge: 0 }));
    };

    let out;
    try {
      const found = router.match(req.method === 'HEAD' ? 'GET' : req.method, url.pathname);
      if (!found) throw new AppError('Page not found.', 404);
      if (found.methodMismatch) throw new AppError('Method not allowed.', 405);
      const { route, params } = found;
      const auth = route.opts.auth || 'any';

      if (auth !== 'any') {
        if (!ctx.actor) {
          if (req.method === 'GET') return finish(ctx, ctx.redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`));
          throw new AppError('Please log in again.', 401);
        }
        const role = ctx.actor.user.role;
        if (auth === 'admin' && role !== 'admin') throw new AppError('Page not found.', 404);
        if ((auth === 'firm' || auth === 'owner') && !ctx.actor.firm) throw new AppError('Page not found.', 404);
        if (auth === 'owner' && role !== 'owner') throw new AppError('Only the firm owner can do this.', 403);
      }
      if (req.method === 'POST') {
        if (!sameOrigin(req.headers)) throw new AppError('This form came from another site and was blocked.', 403);
        if (route.opts.raw) ctx.rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || ''); // e.g. signed webhooks
        const ct =String(req.headers['content-type'] || '').toLowerCase();
        if (ct.startsWith('multipart/form-data')) {
          if (!route.opts.multipart) throw new AppError('Uploads are not accepted here.', 415);
          try {
            const mp = parseMultipart(req.body, req.headers['content-type'], { maxParts: 60 });
            ctx.form = mp.fields;
            ctx.files = mp.files;
          } catch (e) {
            if (e instanceof MultipartError) throw new AppError(e.message, 400);
            throw e;
          }
        } else if (ct.startsWith('application/x-www-form-urlencoded') || !ct) {
          const params = new URLSearchParams(req.body?.toString('utf8') || '');
          for (const [k, v] of params) {
            if (k.endsWith('[]')) (ctx.form[k.slice(0, -2)] ||= []).push(v);
            else if (!(k in ctx.form)) ctx.form[k] = v;
          }
        } else if (!route.opts.raw) throw new AppError('Unsupported form encoding.', 415);
        if (route.opts.csrf !== false && !safeEqual(ctx.form._csrf, ctx.csrf)) throw new AppError('Your form expired. Go back, refresh the page and try again.', 403);
      }

      if (deps.guard) deps.guard(ctx, route);
      out = await route.handler(ctx, params);
    } catch (e) {
      out = deps.errorPage(ctx, e);
    }
    return finish(ctx, out);
  };
}

function finish(ctx, out) {
  const headers = { ...SECURITY_HEADERS, ...(config.secureCookies ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}), ...out.headers, ...ctx.headers };
  if (!headers['Content-Type']) headers['Content-Type'] = 'text/html; charset=utf-8';
  if (!headers['Cache-Control']) headers['Cache-Control'] = 'no-store';
  return { status: out.status || 200, headers, body: out.body ?? '', cookies: ctx.setCookies };
}

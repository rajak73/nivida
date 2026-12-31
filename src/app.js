import { config, featureOn } from './config.js';
import { Router, createHandler, REF_COOKIE, cookieStr, safeLocal } from './web/framework.js';
import { render, homeFor } from './views/layout.js';
import { html, notice, pageHead } from './views/ui.js';
import { AppError, invalid, notFound } from './services/errors.js';
import { TokenBucket, rateKey } from './lib/ratelimit.js';
import { loginThrottled, recordLoginFailure, clearLoginFailures } from './lib/auth.js';
import { clock, istDateInput } from './lib/dates.js';
import * as acc from './services/accounts.js';
import * as cl from './services/clients.js';
import * as cs from './services/consent.js';
import * as vault from './services/vault.js';
import * as bids from './services/bids.js';
import * as ck from './services/checklist.js';
import * as dl from './services/deadlines.js';
import * as plans from './services/plans.js';
import { getFile, readStored, deleteFile } from './services/files.js';
import { tx } from './db.js';
import { audit } from './services/audit.js';
import * as pub from './views/public.js';
import * as cv from './views/clients.js';
import * as bv from './views/bids.js';
import * as mv from './views/misc.js';
import { clientReport } from './views/report.js';
import { packNote, noteLang } from './views/note.js';
import { offerPage } from './views/offer.js';
import { registerContracts } from './routes/contracts.js';
import { registerBilling } from './routes/billing.js';
import { registerAdmin } from './routes/admin.js';

const PDF = 'application/pdf';

export function createApp(db) {
  const r = new Router();
  const hashLimiter = new TokenBucket({ capacity: 12, refillPerSec: 12 / 60 });
  const otpLimiter = new TokenBucket({ capacity: 6, refillPerSec: 6 / 3600 });
  const uploadLimiter = new TokenBucket({ capacity: 40, refillPerSec: 40 / 3600 });
  const tooFast = (ctx, bucket = hashLimiter) => !bucket.take(rateKey(ctx.req.ip));

  const page = (ctx, active, title, body, opts) => {
    ctx.active = active;
    return ctx.page(title, body, opts);
  };
  const file = (ctx, name) => ctx.files.find((f) => f.field === name) || null;
  // Several files from one <input multiple>. A browser sends an empty part when nothing was chosen.
  const packFilesOf = (ctx, name) => ctx.files.filter((f) => f.field === name && f.data?.length);
  /** The size limits shown on the upload screen, checked before anything is read. Returns the problem, or ''. */
  const tooLarge = (files) => {
    const mb = (b) => Math.round(b / (1024 * 1024));
    const big = files.find((x) => x.data.length > config.maxUploadBytes);
    if (big) return `${bids.cleanFileName(big.filename) || 'A file'} is larger than ${mb(config.maxUploadBytes)} MB. Nothing was uploaded.`;
    if (files.reduce((n, x) => n + x.data.length, 0) > config.pack.maxTotalBytes) return `These files are larger than ${mb(config.pack.maxTotalBytes)} MB together. Upload fewer at once and add the rest on the bid page.`;
    return '';
  };
  /** One sentence about what happened to the other files of a pack upload. */
  const packSummary = (r) => {
    const n = (k, one, many) => (k ? `${k} ${k === 1 ? one : many}` : '');
    const done = [n(r.versions, 'corrigendum (amended bid document) added as a new version', 'corrigenda (amended bid documents) added as new versions'), n(r.attachments, 'other file added', 'other files added'), n(r.duplicates, 'file was already in the pack', 'files were already in the pack')].filter(Boolean);
    const skipped = r.skipped.map((x) => `${x.name}: ${x.reason.replace(/\.$/, '')}`);
    return `${done.length ? ` ${done.join(', ')}.` : ''}${skipped.length ? ` Not added: ${skipped.join('; ')}.` : ''}`;
  };
  const actor = (ctx) => ctx.actor;

  // ---------- public ----------
  r.get('/', (ctx) => {
    if (ctx.actor) return ctx.redirect(homeFor(ctx.actor));
    const ref = ctx.req.query.get('ref');
    if (ref && /^[A-Z0-9]{4,12}$/i.test(ref)) ctx.setCookies.push(cookieStr(REF_COOKIE, ref.toUpperCase(), { maxAge: 30 * 86400 }));
    // Offer v2 is behind a switch (OFFER_V2). Off: the old landing page, unchanged.
    if (config.offer.v2) {
      const o = offerPage(config, ctx.req.query.get('v'));
      return page(ctx, '', o.title, o.body, { status: o.status, ...o.opts });
    }
    return page(ctx, '', '', pub.landing(ctx));
  });
  r.get('/healthz', () => ({ status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: 'ok' }));
  // With offer v2 the price is one section of the offer page; the old pricing page stays for when it is off.
  r.get('/pricing', (ctx) => (config.offer.v2 ? ctx.redirect('/#price') : page(ctx, '', 'Pricing', pub.pricing(ctx))));
  r.get('/terms', (ctx) => page(ctx, '', 'Terms', pub.terms(ctx)));
  r.get('/privacy', (ctx) => page(ctx, '', 'Privacy', pub.privacy(ctx)));
  r.get('/grievance', (ctx) => page(ctx, '', 'Grievance officer', pub.grievance(ctx)));
  r.get('/robots.txt', () => ({ status: 200, headers: { 'Content-Type': 'text/plain' }, body: `User-agent: *\nAllow: /$\nAllow: /pricing\nAllow: /terms\nAllow: /privacy\nDisallow: /\n` }));
  r.get('/lang/:l', (ctx, { l }) => {
    ctx.setCookies.push(cookieStr('nv_lang', l === 'hi' ? 'hi' : 'en', { maxAge: 365 * 86400 }));
    return ctx.redirect(ctx.back('/'));
  });

  r.get('/signup', (ctx) => (ctx.actor ? ctx.redirect(homeFor(ctx.actor)) : page(ctx, '', 'Sign up', pub.signup(ctx, { ref: ctx.cookies[REF_COOKIE] || ctx.req.query.get('ref') || '' }))));
  r.post('/signup', (ctx) => {
    if (tooFast(ctx)) return page(ctx, '', 'Sign up', pub.signup(ctx, { values: ctx.form, error: 'Too many attempts. Please wait a minute.' }), { status: 429 });
    try {
      const { userId } = acc.signupFirm(
        db,
        { firmName: ctx.form.firm_name, name: ctx.form.name, email: ctx.form.email, phone: ctx.form.phone, password: ctx.form.password, referralCode: ctx.form.referral_code || ctx.cookies[REF_COOKIE] },
        ctx.req.ip,
      );
      ctx.setFlash('ok', `Welcome! Your ${config.plans.trial.days}-day free trial has started.`);
      return ctx.login(userId, '/dashboard');
    } catch (e) {
      if (e instanceof AppError) return page(ctx, '', 'Sign up', pub.signup(ctx, { values: ctx.form, error: e.message }), { status: 400 });
      throw e;
    }
  });

  r.get('/login', (ctx) => (ctx.actor ? ctx.redirect(homeFor(ctx.actor)) : page(ctx, '', 'Log in', pub.login(ctx, { next: safeLocal(ctx.req.query.get('next'), '') }))));
  r.post('/login', (ctx) => {
    const email = String(ctx.form.email || '').trim().toLowerCase().slice(0, 254);
    const next = safeLocal(ctx.form.next, '');
    if (loginThrottled(ctx.req.ip, email) || tooFast(ctx)) return page(ctx, '', 'Log in', pub.login(ctx, { next, email, error: 'Too many attempts. Wait 15 minutes and try again.' }), { status: 429 });
    const u = acc.authenticate(db, email, ctx.form.password);
    if (!u) {
      recordLoginFailure(ctx.req.ip, email);
      return page(ctx, '', 'Log in', pub.login(ctx, { next, email, error: 'That email and password do not match.' }), { status: 401 });
    }
    clearLoginFailures(ctx.req.ip, email);
    audit(db, { firm: { id: u.firm_id }, user: { id: u.id } }, 'user.login', null, null, null, ctx.req.ip);
    return ctx.login(u.id, next || null);
  });
  r.post('/logout', (ctx) => {
    ctx.logout();
    return ctx.redirect('/');
  });
  r.get('/forgot', (ctx) => page(ctx, '', 'Reset password', pub.forgot(ctx)));
  r.post('/forgot', (ctx) => {
    if (!tooFast(ctx)) acc.requestPasswordReset(db, ctx.form.email, ctx.origin);
    return page(ctx, '', 'Reset password', pub.forgot(ctx, { sent: true }));
  });
  r.get('/reset/:token', (ctx, { token }) => (acc.checkResetToken(db, token) ? page(ctx, '', 'New password', pub.reset(ctx, token)) : page(ctx, '', 'Link expired', html`${pageHead('This link has expired')}<p><a href="/forgot">Ask for a new reset link</a></p>`, { status: 410 })));
  r.post('/reset/:token', (ctx, { token }) => {
    if (tooFast(ctx)) return page(ctx, '', 'New password', pub.reset(ctx, token, 'Too many attempts. Please wait.'), { status: 429 });
    try {
      acc.resetPassword(db, token, ctx.form.password);
      return ctx.ok('/login', 'Password changed. Log in with your new password.');
    } catch (e) {
      if (e instanceof AppError) return page(ctx, '', 'New password', pub.reset(ctx, token, e.message), { status: 400 });
      throw e;
    }
  });
  r.get('/invite/:token', (ctx, { token }) => {
    const inv = acc.inviteByToken(db, token);
    if (!inv) return page(ctx, '', 'Invite expired', html`${pageHead('This invite has expired')}<p>Ask your firm owner for a new invite.</p>`, { status: 410 });
    return page(ctx, '', 'Join', pub.invite(ctx, inv, token));
  });
  r.post('/invite/:token', (ctx, { token }) => {
    const inv = acc.inviteByToken(db, token);
    if (!inv) return ctx.fail('/', 'This invite has expired.');
    if (tooFast(ctx)) return page(ctx, '', 'Join', pub.invite(ctx, inv, token, 'Too many attempts. Please wait.'), { status: 429 });
    try {
      const userId = acc.acceptInvite(db, token, ctx.form);
      return ctx.login(userId, '/dashboard');
    } catch (e) {
      if (e instanceof AppError) return page(ctx, '', 'Join', pub.invite(ctx, inv, token, e.message), { status: 400 });
      throw e;
    }
  });

  // ---------- seller consent (no login; the token is the key) ----------
  const consentLang = (ctx, client) => (['en', 'hi', 'gu'].includes(ctx.req.query.get('lang')) ? ctx.req.query.get('lang') : client?.lang || 'en');
  const consentView = (ctx, token, extra = {}) => {
    const c = cs.consentRequest(db, token);
    if (!c) return page(ctx, '', 'Link expired', html`<div class="consent"><h1>This link has expired</h1><p>Ask your consultant for a new consent link.</p></div>`, { status: 410, bare: true });
    return page(ctx, '', 'Consent', pub.consentPage(ctx, { token, ...c, lang: consentLang(ctx, c.client), otpSent: !!c.req.otp_sent_at, ...extra }), { bare: true, status: extra.error ? 400 : 200 });
  };
  r.get('/consent/manage/:token', (ctx, { token }) => {
    const client = cs.clientByManageToken(db, token);
    return page(ctx, '', 'Your consent', pub.consentManage(ctx, { client, state: cs.consentState(db, client.id), token }), { bare: true });
  });
  r.post('/consent/manage/:token/withdraw', (ctx, { token }) => {
    const client = cs.clientByManageToken(db, token);
    cs.withdrawConsent(db, client, ctx.form.purpose, ctx.req.ip);
    bids.recheckClient(db, client.id);
    return ctx.ok(`/consent/manage/${encodeURIComponent(token)}`, 'Consent withdrawn.');
  });
  r.get('/consent/:token', (ctx, { token }) => consentView(ctx, token));
  r.post('/consent/:token/otp', (ctx, { token }) => {
    if (tooFast(ctx, otpLimiter)) return consentView(ctx, token, { error: 'Too many OTP requests from this network. Try again later.' });
    try {
      const demoOtp = cs.sendConsentOtp(db, token);
      return consentView(ctx, token, { otpSent: true, demoOtp });
    } catch (e) {
      if (e instanceof AppError) return consentView(ctx, token, { error: e.message });
      throw e;
    }
  });
  r.post('/consent/:token/confirm', (ctx, { token }) => {
    const c = cs.consentRequest(db, token);
    const lang = consentLang(ctx, c?.client);
    try {
      const { manageToken } = cs.confirmConsent(db, token, ctx.form.otp, { vault: !!ctx.form.vault, whatsapp: !!ctx.form.whatsapp, price_memory: !!ctx.form.price_memory }, { ip: ctx.req.ip, userAgent: ctx.req.headers['user-agent'] });
      if (c) bids.recheckClient(db, c.client.id);
      return page(ctx, '', 'Thank you', pub.consentDone(ctx, { manageLink: `${ctx.origin}/consent/manage/${manageToken}`, lang }), { bare: true });
    } catch (e) {
      if (e instanceof AppError) return consentView(ctx, token, { error: e.message, otpSent: true });
      throw e;
    }
  });

  // ---------- firm: dashboard ----------
  const F = { auth: 'firm' };
  r.get('/dashboard', F, (ctx) => {
    const a = actor(ctx);
    const fid = a.firm.id;
    const now = clock.now().toISOString();
    const in7 = new Date(clock.now().getTime() + 7 * 86400000).toISOString();
    const today = istDateInput(clock.now());
    const openBids = bids.listBids(db, a, { status: 'open' });
    const expiring = vault.expiringDocuments(db, a, 45);
    const stats = {
      closingSoon: openBids.filter((b) => b.bid_end_at && b.bid_end_at >= now && b.bid_end_at <= in7).length,
      openBids: openBids.filter((b) => !b.bid_end_at || b.bid_end_at >= now).length,
      clients: db.prepare('SELECT COUNT(*) n FROM clients WHERE firm_id = ? AND archived_at IS NULL').get(fid).n,
      expiring: expiring.length,
      paymentsOverdue: db.prepare("SELECT COUNT(*) n FROM awards WHERE firm_id = ? AND paid_on IS NULL AND payment_due IS NOT NULL AND payment_due < ? AND status != 'closed'").get(fid, today).n,
      unpaidInvoices: db.prepare("SELECT COUNT(*) n FROM firm_invoices WHERE firm_id = ? AND status = 'unpaid'").get(fid).n,
    };
    const hasConsentAny = db.prepare('SELECT 1 FROM consents c JOIN clients k ON k.id = c.client_id WHERE k.firm_id = ? AND c.granted = 1 LIMIT 1').get(fid);
    const anyBid = !!db.prepare('SELECT 1 FROM bids WHERE firm_id = ? LIMIT 1').get(fid);
    // With the client list switched off, getting started needs no client detail at all: upload a bid, read its checklist.
    const steps = featureOn('clientList')
      ? [
          { label: 'Add your first seller client', href: '/clients/new', done: stats.clients > 0 },
          { label: 'Get their consent by OTP', href: '/clients', done: !!hasConsentAny },
          { label: 'Add their documents to the vault', href: '/clients', done: !!db.prepare('SELECT 1 FROM documents d JOIN clients c ON c.id = d.client_id WHERE c.firm_id = ? LIMIT 1').get(fid) },
          { label: 'Upload a bid and check every client', href: '/bids/new', done: openBids.length > 0 },
          ...(featureOn('invoices') ? [{ label: 'Fill in your firm profile and UPI ID', href: '/settings', done: !!a.firm.upi_vpa }] : []),
        ]
      : [
          { label: 'Upload a bid you have already filed', href: '/bids/new', done: anyBid },
          { label: 'Mark a line of its checklist Go or No-go', href: openBids[0] ? `/bids/${openBids[0].id}` : '/bids', done: !!db.prepare('SELECT 1 FROM bid_marks m JOIN bids b ON b.id = m.bid_id WHERE b.firm_id = ? LIMIT 1').get(fid) },
          { label: 'Check your firm name and phone for client notes', href: '/settings', done: !!a.firm.phone },
        ];
    return page(ctx, 'dashboard', tr2('Dashboard'), mv.dashboard(ctx, { stats, deadlines: dl.listDeadlines(db, a, { days: 30 }), bids: openBids, expiring, usage: plans.usageSummary(db, a.firm), onboarding: steps.every((s) => s.done) ? [] : steps }));
  });
  const tr2 = (s) => s;

  // ---------- clients ----------
  r.get('/clients', F, (ctx) => {
    const q = ctx.req.query.get('q') || '';
    const archived = ctx.req.query.get('archived') === '1';
    return page(ctx, 'clients', 'Clients', cv.list(ctx, { clients: cl.listClients(db, actor(ctx), { q, archived }), q, archived, usage: plans.usageSummary(db, actor(ctx).firm) }));
  });
  r.get('/clients/new', F, (ctx) => page(ctx, 'clients', 'Add client', cv.clientForm(ctx, { action: '/clients/new', title: 'Add a seller client' })));
  r.post('/clients/new', F, (ctx) => {
    plans.assertCanWrite(actor(ctx).firm);
    try {
      const id = cl.createClient(db, actor(ctx), ctx.form, { maxClients: plans.clientLimitOf(actor(ctx).firm) });
      return ctx.ok(`/clients/${id}`, 'Client added. Next: send them the consent link.');
    } catch (e) {
      if (e instanceof AppError && e.status === 400) return page(ctx, 'clients', 'Add client', cv.clientForm(ctx, { client: ctx.form, action: '/clients/new', title: 'Add a seller client', error: e.message }), { status: 400 });
      throw e;
    }
  });
  r.get('/clients/import', F, (ctx) => page(ctx, 'clients', 'Import', cv.importPage(ctx)));
  r.get('/clients/import/template.csv', F, () => ({ status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="nivida-documents-template.csv"' }, body: cv.IMPORT_TEMPLATE }));
  r.post('/clients/import', { ...F, multipart: true }, (ctx) => {
    plans.assertCanWrite(actor(ctx).firm);
    const f = file(ctx, 'file');
    if (!f) throw invalid('Choose a CSV file.');
    const result = vault.importDocumentsCsv(db, actor(ctx), f.data.toString('utf8').replace(/^﻿/, ''));
    dl.syncExpiryDeadlines(db, actor(ctx).firm.id);
    for (const id of result.clientIds) bids.recheckClient(db, id);
    return page(ctx, 'clients', 'Import', cv.importPage(ctx, { result }));
  });
  r.get('/clients/:id', F, (ctx, { id }) => {
    const a = actor(ctx);
    const client = cl.getClient(db, a, id);
    const tab = ['documents', 'track', 'bids'].includes(ctx.req.query.get('tab')) ? ctx.req.query.get('tab') : 'overview';
    const clientBids = db
      .prepare('SELECT bc.*, b.id AS bid_id, b.bid_number, b.title, b.bid_end_at FROM bid_clients bc JOIN bids b ON b.id = bc.bid_id WHERE bc.client_id = ? ORDER BY b.bid_end_at DESC')
      .all(client.id);
    return page(
      ctx,
      'clients',
      client.legal_name,
      cv.detail(ctx, {
        client,
        tab,
        consent: cs.consentState(db, client.id),
        consentLink: ctx.req.query.get('link') && /^[A-Za-z0-9_-]{20,64}$/.test(ctx.req.query.get('link')) ? `${ctx.origin}/consent/${ctx.req.query.get('link')}` : null,
        documents: vault.listDocuments(db, client.id),
        turnover: cl.turnoverOf(db, client.id),
        experience: cl.experienceOf(db, client.id),
        bids: clientBids,
        matchingBids: bids.matchingBids(db, a, client),
      }),
    );
  });
  r.get('/clients/:id/edit', F, (ctx, { id }) => {
    const client = cl.getClient(db, actor(ctx), id);
    return page(ctx, 'clients', 'Edit client', cv.clientForm(ctx, { client, action: `/clients/${client.id}/edit`, title: `Edit ${client.legal_name}` }));
  });
  r.post('/clients/:id/edit', F, (ctx, { id }) => {
    const client = cl.getClient(db, actor(ctx), id);
    try {
      cl.updateClient(db, actor(ctx), client.id, ctx.form);
      bids.recheckClient(db, client.id);
      return ctx.ok(`/clients/${client.id}`, 'Saved.');
    } catch (e) {
      if (e instanceof AppError && e.status === 400) return page(ctx, 'clients', 'Edit client', cv.clientForm(ctx, { client: { ...client, ...ctx.form }, action: `/clients/${client.id}/edit`, title: `Edit ${client.legal_name}`, error: e.message }), { status: 400 });
      throw e;
    }
  });
  r.post('/clients/:id/consent', F, (ctx, { id }) => {
    const link = cs.startConsent(db, actor(ctx), id, ctx.form.phone, ctx.origin);
    return ctx.ok(`/clients/${Number(id)}?link=${encodeURIComponent(link.split('/').pop())}`, 'Consent link created. Share it with the seller from your phone.');
  });
  r.post('/clients/:id/archive', F, (ctx, { id }) => {
    cl.setArchived(db, actor(ctx), id, true);
    return ctx.ok(`/clients/${Number(id)}`, 'Client archived.');
  });
  r.post('/clients/:id/restore', F, (ctx, { id }) => {
    cl.setArchived(db, actor(ctx), id, false, { maxClients: plans.clientLimitOf(actor(ctx).firm) });
    return ctx.ok(`/clients/${Number(id)}`, 'Client restored.');
  });
  r.post('/clients/:id/erase', { auth: 'owner' }, (ctx, { id }) => {
    eraseClient(db, actor(ctx), id);
    return ctx.ok('/clients', 'All data for this client was erased.');
  });
  r.get('/clients/:id/export', F, (ctx, { id }) => {
    const a = actor(ctx);
    const client = cl.getClient(db, a, id);
    const data = {
      exported_at: new Date().toISOString(),
      client,
      consents: db.prepare('SELECT purpose, granted, notice_version, created_at, withdrawn_at FROM consents WHERE client_id = ?').all(client.id),
      turnover: cl.turnoverOf(db, client.id),
      experience: cl.experienceOf(db, client.id),
      documents: vault.listDocuments(db, client.id).map((d) => ({ id: d.id, type: d.doc_type, title: d.title, ref_no: d.ref_no, issued_on: d.issued_on, expires_on: d.expires_on, has_file: !!d.file_id })),
      bids: db.prepare('SELECT b.bid_number, bc.stage, bc.verdict, bc.result_rank FROM bid_clients bc JOIN bids b ON b.id = bc.bid_id WHERE bc.client_id = ?').all(client.id),
    };
    audit(db, a, 'client.export', 'client', client.id);
    return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="client-${client.id}.json"` }, body: JSON.stringify(data, null, 2) };
  });
  r.post('/clients/:id/turnover', F, (ctx, { id }) => {
    const fys = [].concat(ctx.form.fy || []);
    const amts = [].concat(ctx.form.amount || []);
    cl.setTurnover(db, actor(ctx), id, fys.map((fy, i) => ({ fy, amount: amts[i] })));
    bids.recheckClient(db, Number(id));
    return ctx.ok(`/clients/${Number(id)}?tab=track`, 'Turnover saved.');
  });
  r.post('/clients/:id/experience', F, (ctx, { id }) => {
    cl.addExperience(db, actor(ctx), id, ctx.form);
    bids.recheckClient(db, Number(id));
    return ctx.ok(`/clients/${Number(id)}?tab=track`, 'Order added.');
  });
  r.post('/clients/:id/experience/:eid/delete', F, (ctx, { id, eid }) => {
    cl.removeExperience(db, actor(ctx), id, Number(eid));
    bids.recheckClient(db, Number(id));
    return ctx.ok(`/clients/${Number(id)}?tab=track`, 'Order removed.');
  });

  // ---------- documents (vault) ----------
  r.post('/clients/:id/documents', { ...F, multipart: true }, (ctx, { id }) => {
    plans.assertCanWrite(actor(ctx).firm);
    const f = file(ctx, 'file');
    vault.addDocument(db, actor(ctx), id, ctx.form, f);
    dl.syncExpiryDeadlines(db, actor(ctx).firm.id);
    bids.recheckClient(db, Number(id));
    return ctx.ok(`/clients/${Number(id)}?tab=documents`, 'Document added.');
  });
  r.get('/documents/:id/edit', F, (ctx, { id }) => {
    const d = vault.getDocument(db, actor(ctx), id);
    const client = cl.getClient(db, actor(ctx), d.client_id);
    return page(ctx, 'clients', 'Edit document', html`${pageHead(`Edit: ${d.title}`, { back: [`/clients/${client.id}?tab=documents`, client.legal_name] })}${cv.documentForm(ctx, `/documents/${d.id}/edit`, d)}`);
  });
  r.post('/documents/:id/edit', { ...F, multipart: true }, (ctx, { id }) => {
    const d = vault.getDocument(db, actor(ctx), id);
    vault.updateDocument(db, actor(ctx), d.id, ctx.form, file(ctx, 'file'));
    dl.syncExpiryDeadlines(db, actor(ctx).firm.id);
    bids.recheckClient(db, d.client_id);
    return ctx.ok(`/clients/${d.client_id}?tab=documents`, 'Document updated.');
  });
  r.post('/documents/:id/delete', F, (ctx, { id }) => {
    const d = vault.getDocument(db, actor(ctx), id);
    vault.deleteDocument(db, actor(ctx), d.id);
    bids.recheckClient(db, d.client_id);
    return ctx.ok(`/clients/${d.client_id}?tab=documents`, 'Document deleted.');
  });
  r.get('/documents/:id/file', F, (ctx, { id }) => {
    const f = vault.documentFile(db, actor(ctx), id);
    return { status: 200, headers: { 'Content-Type': f.mime, 'Content-Disposition': `inline; filename="${String(f.name).replace(/[^\w.\- ]+/g, '_')}"`, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'", 'Cache-Control': 'private, no-store' }, body: f.data };
  });

  // ---------- bids ----------
  r.get('/bids', F, (ctx) => {
    const status = ['open', 'closed', 'archived'].includes(ctx.req.query.get('status')) ? ctx.req.query.get('status') : 'open';
    const q = ctx.req.query.get('q') || '';
    return page(ctx, 'bids', 'Bids', bv.list(ctx, { bids: bids.listBids(db, actor(ctx), { status, q }), status, q }));
  });
  r.get('/bids/new', F, (ctx) => page(ctx, 'bids', 'Upload a bid', bv.uploadPage(ctx, { usage: plans.usageSummary(db, actor(ctx).firm) })));
  r.post('/bids/new', { ...F, multipart: true }, async (ctx) => {
    const f = file(ctx, 'file');
    const fail = (msg, status = 400) => page(ctx, 'bids', 'Upload a bid', bv.uploadPage(ctx, { usage: plans.usageSummary(db, actor(ctx).firm), error: msg }), { status });
    if (!f) return fail('Choose the bid PDF.');
    if (tooFast(ctx, uploadLimiter)) return fail('Too many uploads in the last hour. Please wait.', 429);
    // The other files of the pack (attached files, corrigenda), uploaded together with the main bid PDF.
    const others = packFilesOf(ctx, 'others');
    if (others.length + 1 > config.pack.maxFiles) return fail(`Upload at most ${config.pack.maxFiles} files at once. Add the rest on the bid page afterwards.`);
    if (tooLarge([f, ...others])) return fail(tooLarge([f, ...others]), 413);
    try {
      const out = await bids.uploadBid(db, actor(ctx), f.data, f.filename, ctx.origin);
      const labelMode = !featureOn('clientList');
      const added = others.length ? packSummary(await bids.addPackFiles(db, actor(ctx), out.bid.id, others, ctx.origin)) : '';
      if (out.duplicate) return ctx.ok(`/bids/${out.bid.id}`, `You already have this exact bid document.${added}`);
      if (out.versioned) return ctx.ok(`/bids/${out.bid.id}/versions/${out.bid.current_version}`, `This is a new version of ${out.bid.bid_number}. Here is what changed; ${labelMode ? 'your marks on lines that changed went back to Check' : 'every client was re-checked'}.${added}`);
      if (labelMode && String(ctx.form.label || '').trim()) ck.setLabel(db, actor(ctx), out.bid, ctx.form.label);
      return ctx.ok(`/bids/${out.bid.id}`, `${labelMode ? 'Bid read. Here is its checklist. Every line starts at Check.' : 'Bid read. Now check your clients against it.'}${added}`);
    } catch (e) {
      if (e instanceof AppError && e.status < 500) return fail(e.message, e.status);
      throw e;
    }
  });
  const bidView = (ctx, id) => {
    const a = actor(ctx);
    const bid = bids.getBid(db, a, id);
    const doc = bids.currentDoc(db, bid);
    if (!doc) throw notFound('Bid document');
    const reqs = bids.requirementsForBid(db, bid);
    return { a, bid, doc, reqs };
  };
  r.get('/bids/:id', F, (ctx, { id }) => {
    const { a, bid, doc, reqs } = bidView(ctx, id);
    const showConditions = ctx.req.query.get('conditions') === '1';
    const labelMode = !featureOn('clientList');
    const body = bv.detail(ctx, {
      bid,
      doc,
      reqs: showConditions ? reqs : reqs.filter((x) => x.group !== 'conditions'),
      // No client records: one checklist for the bid, under a free-text label.
      checklist: labelMode ? ck.packChecklist(db, bid, reqs) : null,
      clients: labelMode ? [] : bids.bidClients(db, bid.id),
      allClients: labelMode ? [] : cl.listClients(db, a).map((c) => ({ ...c, matched: bids.categoryMatch(c.categories, bid.title) })),
      conflict: labelMode ? { conflict: false, clients: [] } : bids.conflictState(db, bid.id),
      versions: db.prepare('SELECT * FROM bid_versions WHERE bid_id = ? ORDER BY version_no').all(bid.id),
      attachments: bids.packFiles(db, bid).attachments,
      coverage: bids.coverageOf(db, bid, doc),
    });
    return page(ctx, 'bids', bid.bid_number || 'Bid', showConditions ? html`${body}<div class="card"><div class="card-body">${bv.requirementList(ctx, reqs.filter((x) => x.group === 'conditions'), { showConditions: true })}</div></div>` : body);
  });
  r.get('/bids/:id/source', F, (ctx, { id }) => {
    const { bid, doc } = bidView(ctx, id);
    const f = getFile(db, doc.file_id);
    const data = f && readStored(f);
    if (!data) throw notFound('File');
    return { status: 200, headers: { 'Content-Type': PDF, 'Content-Disposition': `inline; filename="${(bid.bid_number || 'bid').replace(/[^\w-]+/g, '_')}.pdf"`, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'", 'Cache-Control': 'private, max-age=3600' }, body: data };
  });
  // The label checklist (client list switched off): the bid's label and the user's own marks.
  r.post('/bids/:id/label', F, (ctx, { id }) => {
    const bid = bids.getBid(db, actor(ctx), id);
    ck.setLabel(db, actor(ctx), bid, ctx.form.label);
    return ctx.ok(`/bids/${bid.id}`, 'Label saved.');
  });
  r.post('/bids/:id/marks', F, (ctx, { id }) => {
    const { a, bid, reqs } = bidView(ctx, id);
    ck.setMark(db, a, bid, reqs, String(ctx.form.req_key || ''), { mark: ctx.form.mark, note: ctx.form.note });
    return ctx.ok(`/bids/${bid.id}#${ck.lineId(ctx.form.req_key)}`, 'Mark saved.');
  });
  // The client note of a label checklist: only the consultant's firm name and phone, never the product name.
  r.get('/bids/:id/note', F, (ctx, { id }) => {
    if (featureOn('clientList')) throw notFound('Page'); // with client records, each client has its own note
    const { a, bid, reqs } = bidView(ctx, id);
    const checklist = ck.packChecklist(db, bid, reqs);
    const lang = noteLang(ctx.req.query.get('lang'));
    return page(ctx, 'bids', `${checklist.label} — ${bid.bid_number || 'bid'}`, packNote(ctx, { firm: a.firm, bid, checklist, lang, coverage: bids.coverageOf(db, bid) }), { bare: true, brand: a.firm.name });
  });
  r.post('/bids/:id/check-all', F, (ctx, { id }) => {
    const n = bids.checkAllClients(db, actor(ctx), id);
    return ctx.ok(`/bids/${Number(id)}`, `Checked ${n} client${n === 1 ? '' : 's'}.`);
  });
  r.post('/bids/:id/clients', F, (ctx, { id }) => {
    bids.addClientsToBid(db, actor(ctx), id, ctx.form.client_ids);
    return ctx.ok(`/bids/${Number(id)}`, 'Clients checked.');
  });
  r.post('/bids/:id/conflict-ack', F, (ctx, { id }) => {
    bids.acknowledgeConflict(db, actor(ctx), id);
    return ctx.ok(`/bids/${Number(id)}`, 'Noted.');
  });
  r.post('/bids/:id/status', F, (ctx, { id }) => {
    bids.setBidStatus(db, actor(ctx), id, ctx.form.status);
    return ctx.ok(`/bids/${Number(id)}`, 'Status saved.');
  });
  r.post('/bids/:id/versions', { ...F, multipart: true }, async (ctx, { id }) => {
    const f = file(ctx, 'file');
    if (!f) return ctx.fail(`/bids/${Number(id)}`, 'Choose the amended bid PDF.');
    try {
      const out = await bids.uploadVersion(db, actor(ctx), id, f.data, f.filename, ctx.origin);
      if (out.duplicate) return ctx.ok(`/bids/${Number(id)}`, 'This is the same document you already have.');
      const bid = bids.getBid(db, actor(ctx), id);
      return ctx.ok(`/bids/${bid.id}/versions/${bid.current_version}`, featureOn('clientList') ? 'New version added. Every client was re-checked.' : 'New version added. Your marks on lines that changed went back to Check.');
    } catch (e) {
      if (e instanceof AppError && e.status < 500) return ctx.fail(`/bids/${Number(id)}`, e.message);
      throw e;
    }
  });
  r.get('/bids/:id/versions/:v', F, (ctx, { id, v }) => {
    const bid = bids.getBid(db, actor(ctx), id);
    const version = db.prepare('SELECT * FROM bid_versions WHERE bid_id = ? AND version_no = ?').get(bid.id, Number(v));
    if (!version || !version.changes) throw notFound('Version');
    return page(ctx, 'bids', 'What changed', bv.versionDiff(ctx, { bid, version, diff: JSON.parse(version.changes), labelMode: !featureOn('clientList') }));
  });
  // Add files to a pack later: any number of PDFs, each sorted into a new version or another file of the pack.
  r.post('/bids/:id/files', { ...F, multipart: true }, async (ctx, { id }) => {
    const files = packFilesOf(ctx, 'files');
    if (!files.length) return ctx.fail(`/bids/${Number(id)}`, 'Choose one or more PDF files.');
    if (files.length > config.pack.maxFiles) return ctx.fail(`/bids/${Number(id)}`, `Upload at most ${config.pack.maxFiles} files at once.`);
    if (tooLarge(files)) return ctx.fail(`/bids/${Number(id)}`, tooLarge(files));
    if (tooFast(ctx, uploadLimiter)) return ctx.fail(`/bids/${Number(id)}`, 'Too many uploads in the last hour. Please wait.');
    const before = bids.getBid(db, actor(ctx), id);
    const out = await bids.addPackFiles(db, actor(ctx), before.id, files, ctx.origin);
    const bid = bids.getBid(db, actor(ctx), id);
    const text = packSummary(out).trim() || 'Nothing was added.';
    const added = out.versions + out.attachments > 0;
    if (out.versions) return ctx.ok(`/bids/${bid.id}/versions/${bid.current_version}`, `${text} ${featureOn('clientList') ? 'Every client was re-checked.' : 'Your marks on lines that changed went back to Check.'}`);
    return added ? ctx.ok(`/bids/${bid.id}`, `${text} The pack still counts as one bid.`) : ctx.fail(`/bids/${bid.id}`, text);
  });
  r.post('/bids/:id/files/:att/kind', F, (ctx, { id, att }) => {
    bids.setAttachmentKind(db, actor(ctx), id, att, ctx.form.kind);
    return ctx.ok(`/bids/${Number(id)}#pack-files`, 'Saved. The checklist was worked out again.');
  });
  r.post('/bids/:id/attachments', { ...F, multipart: true }, async (ctx, { id }) => {
    const f = file(ctx, 'file');
    if (!f) return ctx.fail(`/bids/${Number(id)}`, 'Choose the attachment PDF.');
    try {
      const out = await bids.addAttachment(db, actor(ctx), id, f.data, f.filename, ctx.form.label, ctx.form.kind);
      return ctx.ok(`/bids/${Number(id)}`, out.duplicate ? 'This attachment is already added.' : `Attachment read (${out.doc.pages} pages). ${featureOn('clientList') ? 'Clients were re-checked.' : 'Its lines were added to the checklist.'}`);
    } catch (e) {
      if (e instanceof AppError && e.status < 500) return ctx.fail(`/bids/${Number(id)}`, e.message);
      throw e;
    }
  });
  r.post('/bids/:id/feedback', F, (ctx, { id }) => {
    bids.reportFeedback(db, actor(ctx), id, ctx.form);
    return ctx.ok(`/bids/${Number(id)}`, 'Thank you. We review every report and improve the reader.');
  });
  r.get('/bids/:id/clients/:bc', F, (ctx, { id, bc }) => {
    const a = actor(ctx);
    const bid = bids.getBid(db, a, id);
    let row = bids.getBidClient(db, a, bid.id, bc);
    if (!row.check || row.checked_version !== bid.current_version) {
      bids.checkOne(db, bid, row);
      row = bids.getBidClient(db, a, bid.id, bc);
    }
    const client = cl.getClient(db, a, row.client_id);
    return page(ctx, 'bids', client.legal_name, bv.clientCheck(ctx, { bid, bc: row, client, documents: vault.listDocuments(db, client.id), check: row.check, consentPrices: cs.hasConsent(db, client.id, 'price_memory'), coverage: bids.coverageOf(db, bid) }));
  });
  r.get('/bids/:id/clients/:bc/report', F, (ctx, { id, bc }) => {
    const a = actor(ctx);
    const bid = bids.getBid(db, a, id);
    const row = bids.getBidClient(db, a, bid.id, bc);
    const check = bids.checkOne(db, bid, row);
    const client = cl.getClient(db, a, row.client_id);
    const lang = ['en', 'hi', 'gu'].includes(ctx.req.query.get('lang')) ? ctx.req.query.get('lang') : client.lang;
    return page(ctx, 'bids', `${client.legal_name} — ${bid.bid_number || 'bid'}`, clientReport(ctx, { firm: a.firm, client, bid, check, lang, coverage: bids.coverageOf(db, bid) }), { bare: true, brand: a.firm.name });
  });
  r.post('/bids/:id/clients/:bc/stage', F, (ctx, { id, bc }) => {
    bids.setStage(db, actor(ctx), id, bc, ctx.form.stage);
    return ctx.ok(`/bids/${Number(id)}/clients/${Number(bc)}`, 'Stage saved.');
  });
  r.post('/bids/:id/clients/:bc/result', F, (ctx, { id, bc }) => {
    const out = bids.recordResult(db, actor(ctx), id, bc, ctx.form);
    return ctx.ok(`/bids/${Number(id)}/clients/${Number(bc)}`, out.pricesStored ? 'Result saved.' : 'Result saved (prices not stored: no price-memory consent).');
  });
  r.post('/bids/:id/clients/:bc/override', F, (ctx, { id, bc }) => {
    bids.setOverride(db, actor(ctx), id, bc, ctx.form.req_key, ctx.form);
    return ctx.ok(`/bids/${Number(id)}/clients/${Number(bc)}`, 'Saved.');
  });
  r.post('/bids/:id/clients/:bc/remove', F, (ctx, { id, bc }) => {
    bids.removeClientFromBid(db, actor(ctx), id, Number(bc));
    return ctx.ok(`/bids/${Number(id)}`, 'Client removed from this bid.');
  });
  r.get('/prices', F, (ctx) => {
    const q = ctx.req.query.get('q') || '';
    return page(ctx, 'bids', 'Price memory', mv.priceMemory(ctx, { rows: bids.priceHistory(db, actor(ctx), { q }), q }));
  });

  // ---------- deadlines & notifications ----------
  r.get('/deadlines', F, (ctx) => {
    dl.syncExpiryDeadlines(db, actor(ctx).firm.id);
    const kind = ctx.req.query.get('kind') || '';
    return page(ctx, 'deadlines', 'Deadlines', mv.deadlinesPage(ctx, { deadlines: dl.listDeadlines(db, actor(ctx), { days: 60 }), kind }));
  });
  r.post('/deadlines', F, (ctx) => {
    const title = cl.guardFreeText(ctx.form.title, 'Reminder') || '';
    const when = String(ctx.form.due_at || '');
    if (!title || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) throw invalid('Enter what and when.');
    dl.addManualDeadline(db, actor(ctx), { title, due_at: new Date(`${when}:00+05:30`).toISOString() });
    return ctx.ok('/deadlines', 'Reminder added.');
  });
  r.post('/deadlines/:id/done', F, (ctx, { id }) => {
    dl.markDone(db, actor(ctx), Number(id));
    return ctx.ok(ctx.back('/deadlines'), 'Marked done.');
  });
  r.get('/notifications', F, (ctx) => page(ctx, '', 'Notifications', mv.notifications(ctx, { items: db.prepare('SELECT * FROM notifications WHERE firm_id = ? ORDER BY id DESC LIMIT 200').all(actor(ctx).firm.id) })));
  r.post('/notifications/read', F, (ctx) => {
    db.prepare('UPDATE notifications SET read_at = ? WHERE firm_id = ? AND read_at IS NULL').run(new Date().toISOString(), actor(ctx).firm.id);
    return ctx.redirect('/notifications');
  });

  // ---------- settings ----------
  r.get('/settings', F, (ctx) => {
    const a = actor(ctx);
    const tab = ['team', 'me', 'refer'].includes(ctx.req.query.get('tab')) ? ctx.req.query.get('tab') : 'firm';
    return page(ctx, 'settings', 'Settings', mv.settings(ctx, { tab, firm: a.firm, users: acc.listUsers(db, a), usage: plans.usageSummary(db, a.firm), referralLink: `${ctx.origin}/?ref=${a.firm.referral_code}`, inviteLink: null }));
  });
  r.post('/settings/firm', { auth: 'owner' }, (ctx) => {
    acc.updateFirmProfile(db, actor(ctx), ctx.form);
    return ctx.ok('/settings', 'Firm profile saved.');
  });
  r.post('/settings/me', F, (ctx) => {
    acc.updateMe(db, actor(ctx), { name: ctx.form.name, phone: ctx.form.phone, lang: ctx.form.lang, waOptIn: !!ctx.form.wa_opt_in });
    return ctx.ok('/settings?tab=me', 'Saved.');
  });
  r.post('/settings/password', F, (ctx) => {
    if (tooFast(ctx)) throw new AppError('Too many attempts. Please wait.', 429);
    acc.changePassword(db, actor(ctx), ctx.form.current, ctx.form.password, ctx.session?.token_hash);
    return ctx.ok('/settings?tab=me', 'Password changed.');
  });
  r.post('/settings/team/invite', { auth: 'owner' }, (ctx) => {
    const a = actor(ctx);
    const link = acc.inviteStaff(db, a, ctx.form.email, ctx.origin);
    return page(ctx, 'settings', 'Settings', mv.settings(ctx, { tab: 'team', firm: a.firm, users: acc.listUsers(db, a), usage: plans.usageSummary(db, a.firm), referralLink: `${ctx.origin}/?ref=${a.firm.referral_code}`, inviteLink: link }));
  });
  r.post('/settings/team/:uid/:action', { auth: 'owner' }, (ctx, { uid, action }) => {
    if (!['activate', 'deactivate'].includes(action)) throw notFound();
    acc.setUserActive(db, actor(ctx), Number(uid), action === 'activate');
    return ctx.ok('/settings?tab=team', 'Saved.');
  });

  registerContracts(r, db, { page, file, actor });
  registerBilling(r, db, { page, file, actor });
  registerAdmin(r, db, { page, file, actor });

  // Read-only firms (trial ended, suspended, cancelled) may still pay, change their own account, read and export,
  // and erase a client's data on request (DPDP). Every other write is refused.
  const READ_ONLY_OK = /^\/(logout|billing(\/.*)?|webhooks\/.*|settings\/(password|me)|notifications\/read|clients\/\d+\/erase|admin(\/.*)?)$/;
  // Pages that belong to a switched part (config.features). While the part is off they answer "not found";
  // the code and the stored data are untouched. A seller's own consent pages (/consent/...) always work.
  const SWITCHED = [
    [/^\/contracts(\/|$)/, 'contracts'],
    [/^\/invoices(\.csv)?(\/|$)/, 'invoices'],
    [/^\/clients\/\d+\/statement\/?$/, 'invoices'],
    [/^\/(clients|documents)(\/|$)/, 'clientList'],
    [/^\/prices\/?$/, 'clientList'],
    [/^\/bids\/\d+\/(check-all|clients|conflict-ack)(\/|$)/, 'clientList'],
  ];
  return createHandler(db, r, {
    render,
    homeFor,
    guard(ctx) {
      if (SWITCHED.some(([re, part]) => re.test(ctx.req.path) && !featureOn(part))) throw new AppError('Page not found.', 404);
      if (ctx.req.method === 'POST' && ctx.actor?.firm && !READ_ONLY_OK.test(ctx.req.path)) plans.assertCanWrite(ctx.actor.firm);
    },
    errorPage(ctx, e) {
      const status = e instanceof AppError ? e.status : 500;
      if (!(e instanceof AppError)) console.error('[nivida] request failed', ctx.req.method, ctx.req.path, e);
      if (status === 409 && e.code === 'consent_required') return ctx.fail(ctx.back('/clients'), e.message);
      if (ctx.req.method === 'POST' && status < 500 && status !== 403 && status !== 401 && status !== 413 && status !== 415) return ctx.fail(ctx.back('/dashboard'), e.message);
      const msg = status >= 500 ? 'Something went wrong on our side. Please try again; if it keeps happening, write to support.' : e.message;
      return { status, body: render(ctx, { title: status === 404 ? 'Not found' : 'Error', body: html`${pageHead(status === 404 ? 'Not found' : 'Sorry')}${notice(msg, 'error')}<p><a href="${ctx.actor ? homeFor(ctx.actor) : '/'}">Go back home</a></p>` }) };
    },
  });
}

/** DPDP erasure for one client. Files and documents go; GST invoices the firm issued stay (tax law), with the client's details reduced to the legal name and GSTIN. */
export function eraseClient(db, actor, id) {
  const client = cl.getClient(db, actor, id);
  const keepInvoices = !!db.prepare('SELECT 1 FROM firm_invoices WHERE client_id = ? LIMIT 1').get(client.id);
  const fileIds = db.prepare('SELECT file_id FROM documents WHERE client_id = ? AND file_id IS NOT NULL').all(client.id).map((r) => r.file_id);
  tx(db, () => {
    db.prepare('UPDATE documents SET file_id = NULL WHERE client_id = ?').run(client.id);
    for (const fid of fileIds) deleteFile(db, fid);
    db.prepare('UPDATE client_experience SET document_id = NULL WHERE client_id = ?').run(client.id);
    db.prepare('DELETE FROM deadlines WHERE client_id = ? OR document_id IN (SELECT id FROM documents WHERE client_id = ?)').run(client.id, client.id);
    for (const t of ['documents', 'client_turnover', 'client_experience', 'bid_clients', 'consent_requests', 'awards']) db.prepare(`DELETE FROM ${t} WHERE client_id = ?`).run(client.id);
    if (keepInvoices) {
      // Consent rows keep only that consent was given and withdrawn (no phone, IP or browser), and can never be reused.
      db.prepare("UPDATE consents SET withdrawn_at = coalesce(withdrawn_at, ?), phone = '', ip = NULL, user_agent = NULL WHERE client_id = ?").run(new Date().toISOString(), client.id);
      db.prepare('UPDATE clients SET erased_at = ? WHERE id = ?').run(new Date().toISOString(), client.id);
      db.prepare(
        "UPDATE clients SET trade_name = NULL, pan_masked = NULL, udyam_no = NULL, dpiit_no = NULL, contact_name = NULL, contact_phone = NULL, contact_email = NULL, notes = NULL, categories = NULL, office_states = '', manage_token_hash = NULL, archived_at = coalesce(archived_at, ?) WHERE id = ?",
      ).run(new Date().toISOString(), client.id);
    } else {
      db.prepare('DELETE FROM consents WHERE client_id = ?').run(client.id);
      db.prepare('DELETE FROM clients WHERE id = ?').run(client.id);
    }
    audit(db, actor, 'client.erase', 'client', client.id, { kept_for_invoices: keepInvoices, files: fileIds.length });
  });
}

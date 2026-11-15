// Firm-side subscription billing (/billing) and the Razorpay webhook. Rules: src/services/billing.js.
import { usageSummary } from '../services/plans.js';
import * as billing from '../services/billing.js';
import { AppError } from '../services/errors.js';
import { billingPage, invoiceDocument } from '../views/billing.js';

export function registerBilling(r, db, { page, actor }) {
  const F = { auth: 'firm' };
  const freshFirm = (ctx) => db.prepare('SELECT * FROM firms WHERE id = ?').get(actor(ctx).firm.id);

  r.get('/billing', F, (ctx) => {
    billing.catchUp(db, actor(ctx).firm.id); // a period that ended before the daily job ran is closed first
    const firm = freshFirm(ctx);
    return page(ctx, 'settings', 'Plan & billing', billingPage(ctx, { firm, usage: usageSummary(db, firm), overview: billing.billingOverview(db, firm) }));
  });

  r.post('/billing/choose', { auth: 'owner' }, async (ctx) => {
    const out = billing.choosePlan(db, actor(ctx), String(ctx.form.plan || ''));
    if (out.kind === 'kept') return ctx.ok('/billing', 'You will stay on your current plan.');
    if (out.kind === 'scheduled') return ctx.ok('/billing', `Your plan changes on your next invoice date. Nothing is charged now.`);
    let linkNote = '';
    try {
      await billing.ensurePayLink(db, out.invoiceId);
    } catch (e) {
      linkNote = e instanceof AppError ? ` ${e.message}` : ' The online payment link could not be created; pay by bank transfer or UPI.';
      if (!(e instanceof AppError)) console.error('[nivida] payment link failed', e);
    }
    const inv = billing.getInvoice(db, out.invoiceId);
    const what = out.kind === 'upgrade' ? 'The upgrade starts' : 'Your plan starts';
    return ctx.ok(`/billing/invoices/${inv.id}`, `${out.existing ? 'Your invoice is already issued' : `Invoice ${inv.number} issued`}. ${what} when it is paid.${linkNote}`);
  });

  r.get('/billing/invoices/:id', F, (ctx, { id }) => {
    const inv = billing.invoiceForFirm(db, actor(ctx), id);
    return page(ctx, 'settings', `Invoice ${inv.number}`, invoiceDocument(ctx, { inv, back: ['/billing', 'Plan & billing'], online: billing.razorpayConfigured(), payAction: `/billing/invoices/${inv.id}/pay` }), { bare: true });
  });

  r.post('/billing/invoices/:id/pay', F, async (ctx, { id }) => {
    const inv = billing.invoiceForFirm(db, actor(ctx), id);
    if (inv.status !== 'unpaid') return ctx.ok(`/billing/invoices/${inv.id}`, inv.status === 'paid' ? 'This invoice is already paid.' : 'This invoice is void; nothing is due.');
    if (!billing.razorpayConfigured()) return ctx.fail(`/billing/invoices/${inv.id}`, 'Online payment is not available. Pay by bank transfer or UPI.');
    try {
      await billing.ensurePayLink(db, inv.id);
    } catch (e) {
      if (!(e instanceof AppError)) console.error('[nivida] payment link failed', e);
      return ctx.fail(`/billing/invoices/${inv.id}`, e instanceof AppError ? e.message : 'The online payment link could not be created. Pay by bank transfer or UPI.');
    }
    return ctx.ok(`/billing/invoices/${inv.id}`, 'Payment link ready: use "Pay online".');
  });

  // Razorpay calls this server-to-server; authenticity comes from the HMAC signature, not a session or CSRF token.
  r.post('/webhooks/razorpay', { csrf: false, raw: true }, (ctx) => {
    let out;
    try {
      out = billing.handleRazorpayWebhook(db, ctx.rawBody || Buffer.alloc(0), ctx.req.headers);
    } catch (e) {
      console.error('[nivida] razorpay webhook failed', e);
      out = { status: 500, text: 'error' };
    }
    return { status: out.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: out.text };
  });
}

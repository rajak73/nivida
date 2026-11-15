// Platform admin console. Every route needs role 'admin' (firm users get 404). Admins can read firm-level
// business data (plans, usage, invoices, team, audit) and public bid documents, but there is deliberately no
// route to sellers' vault documents or files.
import { config } from '../config.js';
import { nowIso, clock } from '../lib/dates.js';
import { audit } from '../services/audit.js';
import { changePassword } from '../services/accounts.js';
import { notFound, invalid } from '../services/errors.js';
import { getFile, readStored } from '../services/files.js';
import { periodOf } from '../services/plans.js';
import * as billing from '../services/billing.js';
import * as av from '../views/admin.js';

const A = { auth: 'admin' };

export function registerAdmin(r, db, { page, actor }) {
  const firmOr404 = (id) => {
    const f = db.prepare('SELECT * FROM firms WHERE id = ?').get(Number(id));
    if (!f) throw notFound('Firm');
    return f;
  };

  r.get('/admin', A, (ctx) => {
    const period = periodOf();
    const monthStart = billing.monthStart(period).toISOString();
    const one = (sql, ...p) => Object.values(db.prepare(sql).get(...p))[0] || 0;
    const s = {
      period,
      firms: one('SELECT COUNT(*) FROM firms'),
      paying: one("SELECT COUNT(*) FROM firms WHERE plan IN ('starter','pro') AND plan_status != 'cancelled'"),
      mrr: billing.mrrPaise(db),
      analyses: one('SELECT coalesce(SUM(analyses), 0) FROM usage WHERE period = ?', period),
      bids: one('SELECT COUNT(*) FROM bids'),
      bidsMonth: one('SELECT COUNT(*) FROM bids WHERE created_at >= ?', monthStart),
      clients: one('SELECT COUNT(*) FROM clients WHERE archived_at IS NULL'),
      unpaid: one("SELECT COUNT(*) FROM platform_invoices WHERE status = 'unpaid' AND total_paise > 0"),
      unpaidPaise: one("SELECT coalesce(SUM(total_paise), 0) FROM platform_invoices WHERE status = 'unpaid'"),
      overdue: one("SELECT COUNT(*) FROM firms WHERE plan_status IN ('past_due','suspended')"),
      collected: one("SELECT coalesce(SUM(total_paise), 0) FROM platform_invoices WHERE status = 'paid' AND paid_on >= ?", `${period}-01`),
      outboxFailed: one("SELECT COUNT(*) FROM outbox WHERE status = 'failed'"),
      feedback: one("SELECT COUNT(*) FROM feedback WHERE status = 'open'"),
      trialsEnded: one("SELECT COUNT(*) FROM firms WHERE plan = 'trial' AND trial_ends_at < ?", nowIso()),
      newFirms: one('SELECT COUNT(*) FROM firms WHERE created_at >= ?', monthStart),
    };
    const byPlan = db.prepare("SELECT plan, CASE WHEN admin_suspended_at IS NOT NULL THEN 'suspended' ELSE plan_status END AS status, COUNT(*) n FROM firms GROUP BY 1, 2").all();
    const recent = db.prepare('SELECT * FROM firms ORDER BY id DESC LIMIT 10').all();
    const warnings = [];
    if (!config.operator.gstin && !config.demo) warnings.push('OPERATOR_GSTIN is not set, so invoices to firms are issued without GST. Set it (and OPERATOR_STATE_CODE) once you are GST-registered.');
    if (!config.operator.bankDetails && !config.operator.upiId && !billing.razorpayConfigured()) warnings.push('No payment method is set: add OPERATOR_BANK_DETAILS / OPERATOR_UPI_ID or Razorpay keys so firms can pay.');
    if (billing.razorpayConfigured() && !config.razorpay.webhookSecret) warnings.push('RAZORPAY_WEBHOOK_SECRET is not set: online payments will not be marked paid automatically.');
    return page(ctx, 'admin', 'Admin', av.overview(ctx, { s, byPlan, recent, warnings }));
  });

  // ---------- firms ----------
  r.get('/admin/firms', A, (ctx) => {
    const q = String(ctx.req.query.get('q') || '').trim().slice(0, 100);
    const planFilter = String(ctx.req.query.get('plan') || '');
    const like = `%${q.toLowerCase()}%`;
    const planWhere = planFilter === 'paid' ? "AND f.plan IN ('starter','pro')" : config.plans[planFilter] ? 'AND f.plan = :plan' : '';
    const firms = db
      .prepare(
        `SELECT f.*,
           (SELECT COUNT(*) FROM clients c WHERE c.firm_id = f.id AND c.archived_at IS NULL) AS clients,
           (SELECT analyses FROM usage u WHERE u.firm_id = f.id AND u.period = :period) AS analyses,
           (SELECT COUNT(*) FROM platform_invoices i WHERE i.firm_id = f.id AND i.status = 'unpaid' AND i.total_paise > 0) AS unpaid,
           (SELECT email FROM users u WHERE u.firm_id = f.id AND u.role = 'owner' ORDER BY u.id LIMIT 1) AS owner_email
         FROM firms f
         WHERE (:q = '' OR lower(f.name) LIKE :like OR lower(coalesce(f.legal_name, '')) LIKE :like OR lower(coalesce(f.email, '')) LIKE :like
                OR lower(coalesce(f.gstin, '')) LIKE :like OR lower(coalesce(f.referral_code, '')) = :ql
                OR f.id IN (SELECT firm_id FROM users WHERE firm_id IS NOT NULL AND lower(email) LIKE :like)) ${planWhere}
         ORDER BY f.id DESC LIMIT 300`,
      )
      .all({ period: periodOf(), q, like, ql: q.toLowerCase(), ...(planWhere.includes(':plan') ? { plan: planFilter } : {}) });
    return page(ctx, 'firms', 'Firms', av.firmsList(ctx, { firms, q, planFilter }));
  });

  r.get('/admin/firms/:id', A, (ctx, { id }) => {
    const firm = firmOr404(id);
    const count = (sql) => db.prepare(sql).get(firm.id).n;
    return page(
      ctx,
      'firms',
      firm.name,
      av.firmDetail(ctx, {
        firm,
        users: db.prepare('SELECT id, name, email, role, active, last_login_at FROM users WHERE firm_id = ? ORDER BY role, name').all(firm.id),
        usage: db.prepare('SELECT period, analyses FROM usage WHERE firm_id = ? ORDER BY period DESC LIMIT 12').all(firm.id),
        invoices: billing.firmInvoices(db, firm.id, 50),
        counts: {
          clients: count('SELECT COUNT(*) n FROM clients WHERE firm_id = ? AND archived_at IS NULL'),
          bids: count('SELECT COUNT(*) n FROM bids WHERE firm_id = ?'),
          documents: count('SELECT COUNT(*) n FROM documents d JOIN clients c ON c.id = d.client_id WHERE c.firm_id = ? AND d.deleted_at IS NULL'),
        },
        referrer: firm.referred_by ? db.prepare('SELECT id, name FROM firms WHERE id = ?').get(firm.referred_by) : null,
        referred: count('SELECT COUNT(*) n FROM firms WHERE referred_by = ?'),
        auditRows: auditQuery({ firmId: firm.id, limit: 25 }),
      }),
    );
  });

  const firmAction = (path, fn, msg) =>
    r.post(`/admin/firms/:id/${path}`, A, (ctx, { id }) => {
      const firm = firmOr404(id);
      fn(ctx, firm);
      return ctx.ok(`/admin/firms/${firm.id}`, msg);
    });
  firmAction('extend-trial', (ctx, f) => billing.extendTrial(db, actor(ctx), f.id, ctx.form.days), 'Trial extended.');
  firmAction('plan', (ctx, f) => billing.setPlanByAdmin(db, actor(ctx), f.id, String(ctx.form.plan || '')), 'Plan changed.');
  firmAction('suspend', (ctx, f) => billing.suspendByAdmin(db, actor(ctx), f.id, ctx.form.reason), 'Firm paused (read-only).');
  firmAction('reactivate', (ctx, f) => billing.reactivateByAdmin(db, actor(ctx), f.id), 'Firm reactivated.');
  firmAction('credit', (ctx, f) => billing.addReferralCredit(db, actor(ctx), f.id, ctx.form.months), 'Free months added.');

  // ---------- invoices ----------
  r.get('/admin/invoices', A, (ctx) => {
    const status = ['unpaid', 'paid', 'void'].includes(ctx.req.query.get('status')) ? ctx.req.query.get('status') : '';
    const invoices = db
      .prepare(
        `SELECT i.*, f.name AS firm_name FROM platform_invoices i JOIN firms f ON f.id = i.firm_id
         WHERE (? = '' OR i.status = ?) ORDER BY CASE i.status WHEN 'unpaid' THEN 0 ELSE 1 END, i.id DESC LIMIT 300`,
      )
      .all(status, status)
      .map(billing.hydrateInvoice);
    return page(ctx, 'invoices', 'Invoices', av.invoicesList(ctx, { invoices, status }));
  });
  r.get('/admin/invoices/:id', A, (ctx, { id }) => {
    const inv = billing.getInvoice(db, id);
    if (!inv) throw notFound('Invoice');
    return page(ctx, 'invoices', `Invoice ${inv.number}`, av.invoiceAdmin(ctx, { inv, firm: firmOr404(inv.firm_id) }));
  });
  r.post('/admin/invoices/:id/paid', A, (ctx, { id }) => {
    const out = billing.markPaid(db, Number(id), { paidOn: String(ctx.form.paid_on || ''), ref: ctx.form.reference, via: String(ctx.form.via || ''), actor: actor(ctx) });
    return ctx.ok(ctx.back('/admin/invoices'), out.already ? 'This invoice was already paid.' : `${out.invoice.number} marked paid.`);
  });
  r.post('/admin/invoices/:id/void', A, (ctx, { id }) => {
    const inv = billing.voidInvoice(db, actor(ctx), Number(id), ctx.form.reason);
    return ctx.ok(ctx.back('/admin/invoices'), inv ? `${inv.number} voided.` : 'This invoice was already void.');
  });

  // ---------- extraction feedback ----------
  r.get('/admin/feedback', A, (ctx) => {
    const status = ctx.req.query.get('status') === 'resolved' ? 'resolved' : 'open';
    const items = db
      .prepare(
        `SELECT fb.*, f.name AS firm_name, u.name AS user_name, d.bid_number
         FROM feedback fb LEFT JOIN firms f ON f.id = fb.firm_id LEFT JOIN users u ON u.id = fb.user_id LEFT JOIN bid_docs d ON d.id = fb.bid_doc_id
         WHERE fb.status = ? ORDER BY fb.id DESC LIMIT 300`,
      )
      .all(status);
    return page(ctx, 'feedback', 'Extraction feedback', av.feedbackList(ctx, { items, status }));
  });
  r.post('/admin/feedback/:id/resolve', A, (ctx, { id }) => {
    const fb = db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(id));
    if (!fb) throw notFound('Report');
    if (fb.status !== 'open') throw invalid('This report is already resolved.');
    db.prepare("UPDATE feedback SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ? AND status = 'open'").run(nowIso(), actor(ctx).user.id, fb.id);
    audit(db, { user: actor(ctx).user, firm: { id: fb.firm_id } }, 'admin.feedback_resolve', 'feedback', fb.id, { kind: fb.kind, req_key: fb.req_key });
    return ctx.ok('/admin/feedback', 'Marked resolved.');
  });
  // Public bid documents only (files with no firm). Seller vault files are never served to admins.
  r.get('/admin/bid-docs/:id/source', A, (ctx, { id }) => {
    const d = db.prepare('SELECT * FROM bid_docs WHERE id = ?').get(Number(id));
    const f = d?.file_id ? getFile(db, d.file_id) : null;
    if (!f || f.firm_id !== null || f.mime !== 'application/pdf') throw notFound('Bid document');
    const data = readStored(f);
    if (!data) throw notFound('File');
    return {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${String(d.bid_number || `bid-${d.id}`).replace(/[^\w-]+/g, '_')}.pdf"`, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'", 'Cache-Control': 'private, max-age=600' },
      body: data,
    };
  });

  // ---------- outbox ----------
  r.get('/admin/outbox', A, (ctx) => {
    const status = ctx.req.query.get('status') === 'queued' ? 'queued' : 'failed';
    const items = db
      .prepare(
        `SELECT o.id, o.channel, o.recipient, o.template, o.status, o.attempts, o.error, o.send_after, o.created_at, o.firm_id, f.name AS firm_name
         FROM outbox o LEFT JOIN firms f ON f.id = o.firm_id WHERE o.status IN (${status === 'queued' ? "'queued','sending'" : "'failed'"}) ORDER BY o.id DESC LIMIT 300`,
      )
      .all();
    return page(ctx, 'outbox', 'Outbox', av.outboxList(ctx, { items, status }));
  });
  r.post('/admin/outbox/:id/retry', A, (ctx, { id }) => {
    const m = db.prepare('SELECT id, firm_id, template, status, channel FROM outbox WHERE id = ?').get(Number(id));
    if (!m) throw notFound('Message');
    if (m.status !== 'failed') throw invalid('Only failed messages can be retried.');
    if (m.template === 'consent_otp') throw invalid('OTP messages expire and are not retried. The seller can ask for a new OTP.');
    db.prepare("UPDATE outbox SET status = 'queued', attempts = 0, error = NULL, send_after = ? WHERE id = ? AND status = 'failed'").run(clock.now().toISOString(), m.id);
    audit(db, { user: actor(ctx).user, firm: { id: m.firm_id } }, 'admin.outbox_retry', 'outbox', m.id, { template: m.template, channel: m.channel });
    return ctx.ok('/admin/outbox', 'Message queued again.');
  });

  // ---------- the admin's own login ----------
  r.get('/admin/account', A, (ctx) => page(ctx, 'admin', 'My admin login', av.accountPage(ctx)));
  r.post('/admin/account/password', A, (ctx) => {
    changePassword(db, actor(ctx), ctx.form.current, ctx.form.password, ctx.session?.token_hash);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(actor(ctx).user.id, ctx.session.token_hash);
    return ctx.ok('/admin/account', 'Password changed. Other sessions were logged out.');
  });

  // ---------- audit ----------
  function auditQuery({ firmId = null, action = '', limit = 300 }) {
    return db
      .prepare(
        `SELECT a.*, u.name AS user_name, u.role AS user_role, f.name AS firm_name
         FROM audit a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN firms f ON f.id = a.firm_id
         WHERE (? IS NULL OR a.firm_id = ?) AND (? = '' OR a.action LIKE ?) ORDER BY a.id DESC LIMIT ?`,
      )
      .all(firmId, firmId, action, `${action.replace(/[%_]/g, '')}%`, limit);
  }
  r.get('/admin/audit', A, (ctx) => {
    const raw = Number.parseInt(ctx.req.query.get('firm') || '', 10);
    const firmId = Number.isInteger(raw) && raw > 0 ? raw : null;
    const action = String(ctx.req.query.get('action') || '').trim().slice(0, 60);
    const firm = firmId ? db.prepare('SELECT id, name FROM firms WHERE id = ?').get(firmId) : null;
    return page(ctx, 'audit', 'Audit log', av.auditList(ctx, { rows: auditQuery({ firmId, action }), firm, firmId, action }));
  });
}

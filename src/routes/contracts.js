// Post-award contracts (/contracts/*) and the firm's invoices to its clients (/invoices/*, /clients/:id/statement).
import { config } from '../config.js';
import { AppError } from '../services/errors.js';
import { paiseToInput } from '../lib/money.js';
import { csvResponse } from '../lib/csv.js';
import { qrSvg } from '../lib/qr.js';
import * as aw from '../services/awards.js';
import * as cb from '../services/clientbilling.js';
import { getClient, listClients } from '../services/clients.js';
import * as cv from '../views/contracts.js';
import * as iv from '../views/invoices.js';

const F = { auth: 'firm' };
const isInput = (e) => e instanceof AppError && e.status === 400;
const qInt = (ctx, k) => (/^\d{1,12}$/.test(ctx.req.query.get(k) || '') ? Number(ctx.req.query.get(k)) : null);

export function registerContracts(r, db, { page, actor }) {
  // ================= contracts (post-award) =================

  const daysHint = (source) =>
    source?.paymentDays != null
      ? `${source.paymentDays} days, as stated in the bid${source.paymentPage ? ` (p.${source.paymentPage}, payment timelines)` : ''}.`
      : `Default ${config.defaultPaymentDays} days after CRAC (GeM terms). Check the contract and the current GeM GTC.`;

  const newForm = (ctx, { values, source, error = null, status = 200 }) => {
    const a = actor(ctx);
    const existing = source ? db.prepare('SELECT id, contract_no FROM awards WHERE firm_id = ? AND bid_client_id = ? ORDER BY id').all(a.firm.id, source.id) : [];
    return page(
      ctx,
      'contracts',
      'Add contract',
      cv.contractForm(ctx, {
        values,
        action: '/contracts/new',
        title: 'Add a contract',
        back: source ? [`/bids/${source.bid_id}/clients/${source.id}`, source.bid_number || 'Bid'] : ['/contracts', 'Contracts'],
        clients: source ? null : listClients(db, a),
        source,
        existing,
        error,
        daysHint: daysHint(source),
        today: aw.todayIst(),
      }),
      { status },
    );
  };

  r.get('/contracts', F, (ctx) => {
    const a = actor(ctx);
    const filter = Object.hasOwn(aw.FILTERS, ctx.req.query.get('f')) ? ctx.req.query.get('f') : 'all';
    const clientId = qInt(ctx, 'client');
    const q = String(ctx.req.query.get('q') || '').slice(0, 100);
    return page(
      ctx,
      'contracts',
      'Contracts',
      cv.list(ctx, { rows: aw.listAwards(db, a, { filter, clientId, q }), filter, summary: aw.awardSummary(db, a), clients: listClients(db, a), clientId, q }),
    );
  });

  r.get('/contracts/new', F, (ctx) => {
    const a = actor(ctx);
    const bcId = qInt(ctx, 'bid_client');
    if (bcId) {
      const source = aw.bidSource(db, a, bcId);
      return newForm(ctx, {
        source,
        values: {
          buyer: source.buyer || '',
          value: source.own_price_paise != null ? paiseToInput(source.own_price_paise) : '',
          payment_days: String(source.paymentDays ?? config.defaultPaymentDays),
        },
      });
    }
    const clientId = qInt(ctx, 'client');
    if (clientId) getClient(db, a, clientId);
    return newForm(ctx, { source: null, values: { client_id: clientId || '', payment_days: String(config.defaultPaymentDays) } });
  });

  r.post('/contracts/new', F, (ctx) => {
    const a = actor(ctx);
    try {
      const id = aw.createAward(db, a, ctx.form);
      return ctx.ok(`/contracts/${id}`, 'Contract added. Delivery, payment and ePBG reminders are set from its dates.');
    } catch (e) {
      if (!isInput(e)) throw e;
      const source = ctx.form.bid_client_id ? aw.bidSource(db, a, ctx.form.bid_client_id) : null;
      return newForm(ctx, { source, values: ctx.form, error: e.message, status: 400 });
    }
  });

  r.get('/contracts/:id', F, (ctx, { id }) => {
    const a = actor(ctx);
    const award = aw.getAward(db, a, id);
    const today = aw.todayIst();
    return page(ctx, 'contracts', award.contract_no, cv.detail(ctx, { a: { ...award, age: aw.ageing(award, today) }, deadlines: aw.awardDeadlines(db, a, award.id), today }));
  });

  const editForm = (ctx, award, { values, error = null, status = 200 }) => {
    const source = award.bid_client_id ? (() => {
      try {
        return aw.bidSource(db, actor(ctx), award.bid_client_id);
      } catch {
        return null;
      }
    })() : null;
    return page(
      ctx,
      'contracts',
      'Edit contract',
      cv.contractForm(ctx, {
        values,
        action: `/contracts/${award.id}/edit`,
        title: `Edit ${award.contract_no}`,
        back: [`/contracts/${award.id}`, award.contract_no],
        client: { legal_name: award.client_name },
        error,
        daysHint: daysHint(source),
        today: aw.todayIst(),
      }),
      { status },
    );
  };

  r.get('/contracts/:id/edit', F, (ctx, { id }) => {
    const award = aw.getAward(db, actor(ctx), id);
    return editForm(ctx, award, { values: aw.awardToForm(award) });
  });

  r.post('/contracts/:id/edit', F, (ctx, { id }) => {
    const award = aw.getAward(db, actor(ctx), id);
    try {
      const out = aw.updateAward(db, actor(ctx), award.id, ctx.form);
      return ctx.ok(`/contracts/${award.id}`, out.changed.length ? 'Contract saved.' : 'Nothing changed.');
    } catch (e) {
      if (!isInput(e)) throw e;
      return editForm(ctx, award, { values: { ...aw.awardToForm(award), ...ctx.form }, error: e.message, status: 400 });
    }
  });

  // Quick "next step" forms on the contract page send only the fields of that step.
  r.post('/contracts/:id/update', F, (ctx, { id }) => {
    const award = aw.getAward(db, actor(ctx), id);
    try {
      const out = aw.updateAward(db, actor(ctx), award.id, ctx.form);
      return ctx.ok(`/contracts/${award.id}`, out.changed.length ? `Saved. Status: ${aw.AWARD_STATUS[out.status]}.` : 'Nothing changed.');
    } catch (e) {
      if (!isInput(e)) throw e;
      return ctx.fail(`/contracts/${award.id}`, e.message);
    }
  });

  r.post('/contracts/:id/close', F, (ctx, { id }) => {
    const award = aw.getAward(db, actor(ctx), id);
    try {
      aw.closeAward(db, actor(ctx), award.id, ctx.form.reason);
      return ctx.ok(`/contracts/${award.id}`, 'Contract closed. Its reminders were removed.');
    } catch (e) {
      if (!isInput(e)) throw e;
      return ctx.fail(`/contracts/${award.id}`, e.message);
    }
  });

  r.post('/contracts/:id/reopen', F, (ctx, { id }) => {
    const award = aw.getAward(db, actor(ctx), id);
    aw.reopenAward(db, actor(ctx), award.id);
    return ctx.ok(`/contracts/${award.id}`, 'Contract reopened.');
  });

  r.post('/contracts/:id/delete', F, (ctx, { id }) => {
    aw.deleteAward(db, actor(ctx), id);
    return ctx.ok('/contracts', 'Contract deleted.');
  });

  r.get('/contracts/:id/grievance', F, (ctx, { id }) => {
    const a = actor(ctx);
    const award = aw.getAward(db, a, id);
    const client = getClient(db, a, award.client_id);
    return page(ctx, 'contracts', 'Payment delay help', cv.grievancePage(ctx, { a: award, drafts: aw.grievanceDrafts(award, client) }));
  });

  // ================= invoices (firm → client fees) =================

  r.get('/invoices', F, (ctx) => {
    const a = actor(ctx);
    const status = Object.hasOwn(cb.STATUS_FILTERS, ctx.req.query.get('status')) ? ctx.req.query.get('status') : 'all';
    const clientId = qInt(ctx, 'client');
    const q = String(ctx.req.query.get('q') || '').slice(0, 100);
    return page(
      ctx,
      'invoices',
      'Invoices',
      iv.list(ctx, { rows: cb.listInvoices(db, a, { status, clientId, q }), status, summary: cb.invoiceSummary(db, a), clients: listClients(db, a), clientId, q }),
    );
  });

  r.get('/invoices.csv', F, (ctx) => {
    const a = actor(ctx);
    const status = Object.hasOwn(cb.STATUS_FILTERS, ctx.req.query.get('status')) ? ctx.req.query.get('status') : 'all';
    const res = csvResponse(`invoices-${aw.todayIst()}${status !== 'all' ? `-${status}` : ''}.csv`, cb.invoicesCsv(db, a, { status }));
    res.headers['Cache-Control'] = 'private, no-store';
    return res;
  });

  const newInvoice = (ctx, { clientId, values = {}, error = null, status = 200 }) => {
    const a = actor(ctx);
    const firm = db.prepare('SELECT * FROM firms WHERE id = ?').get(a.firm.id);
    const client = clientId ? getClient(db, a, clientId) : null;
    let regime = null;
    let regimeError = null;
    if (client) {
      try {
        regime = cb.taxRegime(firm, client);
      } catch (e) {
        if (!isInput(e)) throw e;
        regimeError = e.message;
      }
    }
    return page(
      ctx,
      'invoices',
      'New invoice',
      iv.newPage(ctx, { clients: listClients(db, a), client, bids: client ? cb.clientBids(db, a, client.id) : [], regime, regimeError, firm, values, error, today: aw.todayIst() }),
      { status },
    );
  };

  r.get('/invoices/new', F, (ctx) => newInvoice(ctx, { clientId: qInt(ctx, 'client') }));

  r.post('/invoices/new', F, (ctx) => {
    try {
      const id = cb.createInvoice(db, actor(ctx), ctx.form);
      const inv = cb.getInvoice(db, actor(ctx), id);
      return ctx.ok(`/invoices/${id}`, `Invoice ${inv.number} created.`);
    } catch (e) {
      if (!isInput(e)) throw e;
      const clientId = /^\d{1,12}$/.test(String(ctx.form.client_id || '')) ? Number(ctx.form.client_id) : null;
      return newInvoice(ctx, { clientId, values: ctx.form, error: e.message, status: 400 });
    }
  });

  r.get('/invoices/:id', F, (ctx, { id }) => {
    const a = actor(ctx);
    const inv = cb.getInvoice(db, a, id);
    const doc = cb.invoiceDocument(db, a, inv);
    const qr = doc.upi ? qrSvg(doc.upi, { label: `UPI QR code to pay invoice ${inv.number}`, px: 168 }) : null;
    return page(ctx, 'invoices', inv.number, iv.invoicePage(ctx, { inv, doc, qr, today: aw.todayIst() }), { bare: true, brand: doc.firm.name });
  });

  const invoiceAction = (path, fn, msg) =>
    r.post(`/invoices/:id/${path}`, F, (ctx, { id }) => {
      const inv = cb.getInvoice(db, actor(ctx), id);
      try {
        fn(ctx, inv);
        return ctx.ok(`/invoices/${inv.id}`, msg(inv));
      } catch (e) {
        if (!isInput(e)) throw e;
        return ctx.fail(`/invoices/${inv.id}`, e.message);
      }
    });
  invoiceAction('paid', (ctx, inv) => cb.markPaid(db, actor(ctx), inv.id, ctx.form), (inv) => `${inv.number} marked paid.`);
  invoiceAction('unpaid', (ctx, inv) => cb.markUnpaid(db, actor(ctx), inv.id), (inv) => `${inv.number} marked unpaid.`);
  invoiceAction('void', (ctx, inv) => cb.voidInvoice(db, actor(ctx), inv.id, ctx.form.reason), (inv) => `${inv.number} is void. It keeps its number.`);

  r.get('/clients/:id/statement', F, (ctx, { id }) => {
    const a = actor(ctx);
    const st = cb.clientStatement(db, a, id);
    const firm = db.prepare('SELECT * FROM firms WHERE id = ?').get(a.firm.id);
    return page(ctx, 'invoices', `Statement: ${st.client.legal_name}`, iv.statementPage(ctx, { st, firm, today: aw.todayIst() }), { bare: true, brand: firm.name });
  });
}

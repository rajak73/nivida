import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, giveConsent, fixture } from './helpers.js';
import { makeGstin } from '../src/lib/gstin.js';

test('the seller report reads in the seller language and never shows "vault" or a team member name', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Patel Steel Works', gstin: makeGstin('24', 'ABCPP1234F'), contact_phone: '9825099999', lang: 'gu', biz_type: 'trader', mse_class: 'micro', udyam_no: 'UDYAM-GJ-01-0099887' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId, { vault: '1' });
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'udyam_certificate', title: 'Udyam' }, {});
  await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-goods-oem.pdf') } });
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.post(`/bids/${bid.id}/check-all`);
  const bc = db.prepare('SELECT * FROM bid_clients').get();
  await b.post(`/bids/${bid.id}/clients/${bc.id}/override`, { req_key: 'doc:iso_9001', status: 'met', note: 'renewal seen on portal' });
  const gu = await b.get(`/bids/${bid.id}/clients/${bc.id}/report?lang=gu`);
  assert.match(gu.text, /ISO 9001 પ્રમાણપત્ર/, 'Gujarati document title');
  assert.match(gu.text, /હજુ અમારી પાસે નથી/, 'Gujarati reason for a missing document');
  assert.match(gu.text, /ટ્રેડરને EMD માંથી છૂટ નથી/, 'trader EMD reason in Gujarati');
  assert.match(gu.text, /તમારા સલાહકારે પુષ્ટિ કરી/, 'override shown as confirmed by the consultant');
  assert.doesNotMatch(gu.text, /vault|Rakesh Shah|renewal seen on portal/i, 'no consultant-only words, names or notes');
  const hi = await b.get(`/bids/${bid.id}/clients/${bc.id}/report?lang=hi`);
  assert.match(hi.text, /ISO 9001 प्रमाणपत्र/);
  assert.match(hi.text, /अभी हमारे पास नहीं है/);
  const en = await b.get(`/bids/${bid.id}/clients/${bc.id}/report?lang=en`);
  assert.match(en.text, /Not yet with us/);
  assert.doesNotMatch(en.text, /vault/i);
  // Client list shows consent state and expired documents
  const list = await b.get('/clients');
  assert.match(list.text, /Given/);
});

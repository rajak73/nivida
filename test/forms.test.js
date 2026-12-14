import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, fixture } from './helpers.js';
import { makeGstin } from '../src/lib/gstin.js';
import { parseMultipart, addFormField } from '../src/lib/multipart.js';

// Regression tests for multi-value form fields. A browser posts a <select multiple> as the select's
// own name repeated once per chosen option, so these tests read the field name from the rendered
// page instead of assuming one.

const multiSelectName = (pageHtml) => {
  const m = pageHtml.match(/<select name="([^"]+)"[^>]*\smultiple/);
  assert.ok(m, 'page has a multiple select');
  return m[1];
};

test('addFormField: "name[]" collects every value, a repeated plain name keeps the first', () => {
  const form = {};
  addFormField(form, 'ids[]', '1');
  addFormField(form, 'ids[]', '2');
  addFormField(form, 'note', 'first');
  addFormField(form, 'note', 'second');
  assert.deepEqual(form, { ids: ['1', '2'], note: 'first' });

  // Mixing a plain key and the array form must not crash; the array wins.
  const mixed = {};
  addFormField(mixed, 'ids', 'x');
  addFormField(mixed, 'ids[]', '1');
  assert.deepEqual(mixed.ids, ['1']);

  // Prototype keys are ignored safely.
  const proto = {};
  addFormField(proto, '__proto__[]', 'x');
  assert.equal({}.polluted, undefined);
});

test('multipart: repeated "name[]" parts become an array', () => {
  const boundary = 'b0undary';
  const part = (name, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
  const body = Buffer.from(part('states[]', '24') + part('states[]', '27') + part('title', 'a') + part('title', 'b') + `--${boundary}--\r\n`);
  const { fields } = parseMultipart(body, `multipart/form-data; boundary=${boundary}`);
  assert.deepEqual(fields.states, ['24', '27']);
  assert.equal(fields.title, 'a');
});

test('"Add clients" adds every client chosen in the multiple select, not just the first', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  const names = ['Patel Steel Works', 'Shah Traders', 'Mehta Infra'];
  for (const [i, legal_name] of names.entries()) {
    const res = await b.post('/clients/new', { legal_name, gstin: makeGstin('24', `ABCDE${1234 + i}F`) });
    assert.match(res.text, /Client added/);
  }
  let res = await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-furniture-multiitem.pdf') } });
  assert.match(res.text, /Bid read/);
  const bid = db.prepare('SELECT * FROM bids').get();

  res = await b.get(`/bids/${bid.id}`);
  const field = multiSelectName(res.text);
  assert.equal(field, 'client_ids[]');
  const ids = db.prepare('SELECT id FROM clients ORDER BY id').all().map((r) => String(r.id));
  await b.post(`/bids/${bid.id}/clients`, { [field]: ids });
  const added = db.prepare('SELECT client_id FROM bid_clients WHERE bid_id = ? ORDER BY client_id').all(bid.id).map((r) => String(r.client_id));
  assert.deepEqual(added, ids);
});

test('client office states keep every state chosen in the multiple select', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  const page = await b.get('/clients/new');
  const field = multiSelectName(page.text);
  assert.equal(field, 'office_states[]');
  const res = await b.post('/clients/new', { legal_name: 'Patel Steel Works', gstin: makeGstin('24', 'ABCDE1234F'), [field]: ['27', '09'] });
  assert.match(res.text, /Client added/);
  const row = db.prepare('SELECT office_states FROM clients').get();
  assert.deepEqual(row.office_states.split(',').sort(), ['09', '24', '27']);
});

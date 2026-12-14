import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, fixture } from './helpers.js';
import { config } from '../src/config.js';
import { setAiClient, processAiQueue, SCHEMA, SYSTEM } from '../src/extract/ai.js';
import { requirementsForBid, recheckBidsUsingDoc } from '../src/services/bids.js';

test('AI pass: sends only ATC text with a cached system prompt and a JSON schema, merges results by key', async () => {
  const calls = [];
  setAiClient({
    beta: {
      messages: {
        async create(req) {
          calls.push(req);
          return {
            stop_reason: 'end_turn',
            model: 'claude-opus-5-5',
            usage: { input_tokens: 3000, output_tokens: 400, cache_read_input_tokens: 0 },
            content: [{ type: 'text', text: JSON.stringify({ requirements: [
              { clause: '10', type: 'iso_9001', what: 'ISO 9001', mandatory: true, quote: 'must have ISO 9001 certification' },
              { clause: '12', type: 'nsic_certificate', what: 'NSIC registration', mandatory: true, quote: 'NSIC' },
              { clause: '12', type: 'other', what: 'Defence vendor registration', mandatory: true, quote: 'registered vendor' },
              { clause: '999', type: 'pan_card', what: 'ignored: unknown clause', mandatory: true, quote: 'x' },
            ] }) }],
          };
        },
      },
    },
  });
  const old = { ...config.ai };
  config.ai.enabled = true;
  try {
    const { db, handle } = makeApp();
    const b = await signup(handle);
    await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-goods-oem.pdf') } });
    assert.equal(db.prepare('SELECT ai_status FROM bid_docs').get().ai_status, 'none');
    const n = await processAiQueue(db, { onDone: (id) => recheckBidsUsingDoc(db, id) });
    assert.equal(n, 1);
    const req = calls[0];
    assert.equal(req.model, config.ai.model);
    assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(req.fallbacks, 'default');
    assert.equal(req.system[0].cache_control.type, 'ephemeral');
    assert.equal(req.system[0].text, SYSTEM);
    assert.deepEqual(req.output_config.format, { type: 'json_schema', schema: SCHEMA });
    assert.match(req.messages[0].content, /^Bid ATC clauses:/);
    assert.doesNotMatch(req.messages[0].content, /Shah GeM|owner@shahgem/, 'no firm data is sent');
    const bid = db.prepare('SELECT * FROM bids').get();
    const reqs = requirementsForBid(db, bid);
    const iso = reqs.find((r) => r.key === 'doc:iso_9001');
    assert.ok(iso.cites.length >= 2, 'rule + AI citations merged on one item');
    assert.ok(reqs.find((r) => r.key === 'doc:nsic_certificate' && r.source === 'ai'));
    assert.ok(reqs.find((r) => r.group === 'review' && /Defence vendor registration/.test(r.title)));
    assert.ok(!reqs.some((r) => /ignored/.test(r.title)));
    // A refusal marks the document failed and leaves the rule-based checklist in place.
    setAiClient({ beta: { messages: { create: async () => ({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }) } } });
    db.prepare("UPDATE bid_docs SET ai_status = 'none', ai_result = NULL").run();
    await processAiQueue(db);
    assert.equal(db.prepare('SELECT ai_status FROM bid_docs').get().ai_status, 'failed');
  } finally {
    Object.assign(config.ai, old);
    setAiClient(null);
  }
});

test('AI off: new documents are skipped and nothing is called', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  assert.equal(db.prepare('SELECT ai_status FROM bid_docs').get().ai_status, 'skipped');
  assert.equal(await processAiQueue(db), 0);
});

test('AI pass interrupted by a restart: a row left "running" goes back in the queue at startup', async () => {
  const { recoverStuckAiRuns } = await import('../src/extract/ai.js');
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  const doc = db.prepare('SELECT id FROM bid_docs').get();
  db.prepare("UPDATE bid_docs SET ai_status = 'running' WHERE id = ?").run(doc.id);
  assert.equal(recoverStuckAiRuns(db), 1);
  assert.equal(db.prepare('SELECT ai_status FROM bid_docs WHERE id = ?').get(doc.id).ai_status, 'none');
  assert.equal(recoverStuckAiRuns(db), 0, 'nothing else touched');
});

// Optional AI reading of buyer-added terms (ATC). Off unless AI_ATC_ENABLED=1.
// Only the ATC clause text of a PUBLIC bid document is sent — never seller documents or firm data.
// Results are merged with the rule-based requirements (same keys, so duplicates collapse into one item
// with both citations). Fixed table fields are always parsed by code, not by the model (panel N12).
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { DOC_TYPES, PER_BID_DOCS } from './taxonomy.js';

const ACTIONS = { action_physical: 'Deliver hard copies / originals to the buyer', action_prebid: 'Attend the pre-bid meeting', action_site_visit: 'Visit the site', action_presentation: 'Presentation, demonstration or POC', action_sample: 'Submit samples' };
const TYPE_KEYS = [...Object.keys(DOC_TYPES), ...Object.keys(PER_BID_DOCS), ...Object.keys(ACTIONS), 'other'];

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['requirements'],
  properties: {
    requirements: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['clause', 'type', 'what', 'mandatory', 'quote'],
        properties: {
          clause: { type: 'string', description: 'The clause id exactly as given, e.g. "2.4"' },
          type: { type: 'string', enum: TYPE_KEYS },
          what: { type: 'string', description: 'Short plain-English name of what the bidder must have, submit or do' },
          mandatory: { type: 'boolean' },
          quote: { type: 'string', description: 'The exact words from the clause that ask for it (max ~200 characters)' },
        },
      },
    },
  },
};

// Stable system prompt (cached). Keep it byte-identical between requests: no dates, no ids.
export const SYSTEM = `You read the buyer-added terms and conditions (ATC) of Indian Government e-Marketplace (GeM) bids for a tender consultant.
List every thing the BIDDER must HAVE, SUBMIT or DO for the bid itself (before or with the bid submission).

Do not list:
- duties after the contract is awarded (delivery, wages, penalties, warranty service, invoicing, performance security after award);
- general contract conditions (option clause, assignment, arbitration, payment terms);
- template sentences that ask for nothing specific (for example "Bidder's offer is liable to be rejected if they don't upload any of the certificates sought").
Mark "mandatory" true when the clause says must, shall, required, mandatory, has to, or that the offer will be rejected; false when it is optional or applies only to some bidders ("if applicable", "in case of imported products").
Use one "type" per item:
${Object.entries(DOC_TYPES)
  .filter(([k]) => k !== 'other')
  .map(([k, v]) => `- ${k}: ${v.label}`)
  .join('\n')}
${Object.entries(PER_BID_DOCS)
  .map(([k, v]) => `- ${k}: ${v} (prepared for this bid)`)
  .join('\n')}
${Object.entries(ACTIONS)
  .map(([k, v]) => `- ${k}: ${v}`)
  .join('\n')}
- other: anything else the bidder must have or submit (describe it in "what").
One item per distinct thing per clause. Quote the clause's own words. If a clause asks for nothing, list nothing for it.`;

let clientOverride = null;
let sdkClient = null;
/** Tests inject a fake client with the same `beta.messages.create` shape. */
export function setAiClient(c) {
  clientOverride = c;
}

/** One SDK client for the process, with an explicit per-request timeout and retry budget. */
function client() {
  if (clientOverride) return clientOverride;
  sdkClient ||= new Anthropic({
    ...(config.ai.apiKey ? { apiKey: config.ai.apiKey } : {}),
    timeout: config.ai.timeoutMs,
    maxRetries: config.ai.maxRetries,
  });
  return sdkClient;
}

export const aiEnabled = () => !!(config.ai.enabled && (config.ai.apiKey || clientOverride || process.env.ANTHROPIC_AUTH_TOKEN));

/** Group ATC clauses into request-sized chunks (no clause is cut or dropped). */
function chunks(clauses, maxChars = 40000) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const c of clauses) {
    const line = `[${c.no} | page ${c.page}${c.category ? ` | ${c.category}` : ''}] ${String(c.text).replace(/\s+/g, ' ').trim()}`;
    if (cur.length && size + line.length > maxChars) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push({ c, line });
    size += line.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Read the ATC of a parsed bid with the model. Returns { requirements, usage, model } or throws.
 * Requirements use the same shape as buildRequirements() so they merge by key.
 */
export async function readAtcWithAi(parsed) {
  const clauses = (parsed.atc || []).filter((c) => String(c.text || '').trim().length > 20).slice(0, config.ai.maxClausesPerBid);
  if (!clauses.length) return { requirements: [], usage: null, model: config.ai.model };
  const byNo = new Map(clauses.map((c) => [String(c.no), c]));
  const reqs = [];
  const usage = { input: 0, output: 0, cacheRead: 0 };
  let servedBy = config.ai.model;
  for (const part of chunks(clauses)) {
    const response = await client().beta.messages.create({
      model: config.ai.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: `Bid ATC clauses:\n\n${part.map((p) => p.line).join('\n\n')}` }],
    });
    if (response.stop_reason === 'refusal') throw new Error(`The model declined to read this bid (${response.stop_details?.category || 'no category'}).`);
    if (response.stop_reason === 'max_tokens') throw new Error('The model reply was cut off; the bid was too long for one pass.');
    servedBy = response.model || servedBy;
    usage.input += response.usage?.input_tokens || 0;
    usage.output += response.usage?.output_tokens || 0;
    usage.cacheRead += response.usage?.cache_read_input_tokens || 0;
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('The model reply was not valid JSON.');
    }
    for (const r of data.requirements || []) {
      const c = byNo.get(String(r.clause));
      if (!c || !TYPE_KEYS.includes(r.type)) continue;
      const cite = { page: c.page, ref: `ATC ${c.no}${c.category ? ` (${c.category})` : ''}`, quote: String(r.quote || c.text).slice(0, 320) };
      const base = { cites: [cite], mandatory: !!r.mandatory, confidence: 'medium', source: 'ai', detail: '' };
      if (Object.hasOwn(DOC_TYPES, r.type) && r.type !== 'other') reqs.push({ ...base, key: `doc:${r.type}`, group: 'documents', title: DOC_TYPES[r.type].label, check: { type: 'docs' }, docTypes: [r.type] });
      else if (Object.hasOwn(PER_BID_DOCS, r.type)) reqs.push({ ...base, key: `prepare:${r.type}`, group: 'prepare', title: PER_BID_DOCS[r.type], check: { type: 'prepare' }, docTypes: [] });
      else if (Object.hasOwn(ACTIONS, r.type)) reqs.push({ ...base, key: `action:${r.type.slice(7)}`, group: 'actions', title: ACTIONS[r.type], check: { type: 'action' }, docTypes: [] });
      else reqs.push({ ...base, key: `review:ai:${c.no}:${reqs.length}`, group: 'review', title: `Check ATC ${c.no}: ${String(r.what).slice(0, 90)}`, check: { type: 'review' }, docTypes: [], confidence: 'low' });
    }
  }
  return { requirements: reqs, usage, model: servedBy };
}

/**
 * Put documents left in ai_status='running' back in the queue. A row is only 'running' while this
 * process is awaiting the model, so any such row at startup was claimed by a process that crashed or
 * was restarted mid-request; without this it would never be picked up again. Call once at boot
 * (Nivida runs as a single process). Returns how many rows were re-queued.
 */
export function recoverStuckAiRuns(db) {
  return Number(db.prepare("UPDATE bid_docs SET ai_status = 'none' WHERE ai_status = 'running'").run().changes);
}

/** Process bid documents waiting for the AI pass. Safe to call often; one document at a time. */
let running = false;
export async function processAiQueue(db, { limit = 5, onDone = null } = {}) {
  if (!aiEnabled() || running) return 0;
  running = true;
  let n = 0;
  try {
    const rows = db.prepare("SELECT id, parsed FROM bid_docs WHERE ai_status = 'none' ORDER BY id LIMIT ?").all(limit);
    for (const row of rows) {
      const claim = db.prepare("UPDATE bid_docs SET ai_status = 'running' WHERE id = ? AND ai_status = 'none'").run(row.id);
      if (!claim.changes) continue;
      try {
        const out = await readAtcWithAi(JSON.parse(row.parsed));
        db.prepare("UPDATE bid_docs SET ai_status = 'done', ai_result = ? WHERE id = ?").run(JSON.stringify({ ...out, at: new Date().toISOString() }), row.id);
        n++;
        if (onDone) onDone(row.id);
      } catch (e) {
        const transient = e instanceof Anthropic.RateLimitError || e instanceof Anthropic.APIConnectionError || (e instanceof Anthropic.APIError && Number(e.status) >= 500);
        db.prepare('UPDATE bid_docs SET ai_status = ?, ai_result = ? WHERE id = ?').run(transient ? 'none' : 'failed', JSON.stringify({ error: String(e.message).slice(0, 300) }), row.id);
        if (transient) break; // try again on the next run
      }
    }
  } finally {
    running = false;
  }
  return n;
}

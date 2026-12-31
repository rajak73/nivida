// Shared view helpers and components. Every interpolation is escaped by html``.
import { html, raw } from '../lib/html.js';
import { fmtDate, fmtDateTime, relDays, clock, istDayIndex } from '../lib/dates.js';
import { inr } from '../lib/money.js';
import { t } from '../web/i18n.js';

export { html, raw, fmtDate, fmtDateTime, relDays, inr };

export const csrfField = (ctx) => html`<input type="hidden" name="_csrf" value="${ctx.csrf}">`;
export const tr = (ctx, s) => t(ctx.lang, s);

export function form(ctx, action, body, { method = 'post', multipart = false, cls = 'form', confirm = null, id = null } = {}) {
  return html`<form method="${method}" action="${action}" class="${cls}"${multipart ? raw(' enctype="multipart/form-data"') : ''}${confirm ? raw(` data-confirm="${escAttr(confirm)}"`) : ''}${id ? raw(` id="${escAttr(id)}"`) : ''}>
    ${method === 'post' ? csrfField(ctx) : ''}${body}
  </form>`;
}

const escAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function field(label, input, { hint = '', id = '' } = {}) {
  return html`<label class="field"${id ? raw(` for="${escAttr(id)}"`) : ''}><span class="label">${label}</span>${input}${hint ? html`<span class="hint">${hint}</span>` : ''}</label>`;
}

export function input(name, value = '', { type = 'text', required = false, placeholder = '', max = null, min = null, step = null, autocomplete = null, pattern = null, inputmode = null, accept = null, multiple = false, id = null, label = null } = {}) {
  const attrs = [
    `type="${type}"`,
    `name="${escAttr(name)}"`,
    type !== 'file' && value !== null && value !== undefined ? `value="${escAttr(value)}"` : '',
    required ? 'required' : '',
    placeholder ? `placeholder="${escAttr(placeholder)}"` : '',
    max !== null ? `${type === 'text' || type === 'email' || type === 'password' || type === 'tel' ? 'maxlength' : 'max'}="${escAttr(max)}"` : '',
    min !== null ? `min="${escAttr(min)}"` : '',
    step !== null ? `step="${escAttr(step)}"` : '',
    autocomplete ? `autocomplete="${escAttr(autocomplete)}"` : '',
    pattern ? `pattern="${escAttr(pattern)}"` : '',
    inputmode ? `inputmode="${escAttr(inputmode)}"` : '',
    accept ? `accept="${escAttr(accept)}"` : '',
    multiple ? 'multiple' : '',
    id ? `id="${escAttr(id)}"` : '',
    label ? `aria-label="${escAttr(label)}"` : '',
  ].filter(Boolean);
  return raw(`<input ${attrs.join(' ')}>`);
}

export function textarea(name, value = '', { rows = 3, max = 2000, placeholder = '', label = null } = {}) {
  return html`<textarea name="${name}" rows="${rows}" maxlength="${max}" placeholder="${placeholder}"${label ? raw(` aria-label="${escAttr(label)}"`) : ''}>${value || ''}</textarea>`;
}

/** `options` is an object {value: label} or, when the order matters (numeric-looking keys such as state codes), an array of [value, label] pairs. */
export function select(name, options, selected, { required = false, multiple = false, size = null, label = null } = {}) {
  const sel = new Set([].concat(selected ?? []).map(String));
  const pairs = Array.isArray(options) ? options : Object.entries(options);
  // A multiple select posts one key per chosen option. The form parsers keep only the first value of a
  // repeated plain key, so multiple selects use the "name[]" convention, which the parsers collect into an array.
  if (multiple && !name.endsWith('[]')) name = `${name}[]`;
  return html`<select name="${name}"${required ? raw(' required') : ''}${multiple ? raw(' multiple') : ''}${size ? raw(` size="${Number(size)}"`) : ''}${label ? raw(` aria-label="${escAttr(label)}"`) : ''}>
    ${pairs.map(([v, l]) => html`<option value="${v}"${sel.has(String(v)) ? raw(' selected') : ''}>${l}</option>`)}
  </select>`;
}

export const checkbox = (name, label, checked = false, { value = '1', required = false } = {}) =>
  html`<label class="check"><input type="checkbox" name="${name}" value="${value}"${checked ? raw(' checked') : ''}${required ? raw(' required') : ''}> <span>${label}</span></label>`;

export const button = (label, { cls = 'btn', name = null, value = null, type = 'submit' } = {}) =>
  html`<button type="${type}" class="${cls}"${name ? raw(` name="${escAttr(name)}" value="${escAttr(value ?? '')}"`) : ''}>${label}</button>`;

export const linkBtn = (href, label, cls = 'btn') => html`<a class="${cls}" href="${href}">${label}</a>`;

export function table(headers, rows, { empty = 'Nothing here yet.', cls = 'table' } = {}) {
  if (!rows.length) return html`<p class="empty">${empty}</p>`;
  return html`<div class="table-wrap"><table class="${cls}">
    <thead><tr>${headers.map((h) => html`<th>${h}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr>${r.map((c, i) => html`<td data-label="${typeof headers[i] === 'string' ? headers[i] : ''}">${c}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

const STATUS_CLS = { met: 'ok', exempt: 'ok', go: 'ok', paid: 'ok', missing: 'bad', expired: 'bad', no_go: 'bad', overdue: 'bad', todo: 'warn', review: 'warn', check: 'warn', unpaid: 'warn', info: 'muted', na: 'muted', void: 'muted' };
const STATUS_TXT = { met: 'Met', exempt: 'Exempt', missing: 'Missing', expired: 'Expired', todo: 'To prepare', review: 'Review', info: 'Info', na: 'Not applicable', go: 'Go', no_go: 'No-go', check: 'Check', paid: 'Paid', unpaid: 'Unpaid', overdue: 'Overdue', void: 'Void' };

export const badge = (ctx, status, label = null) => html`<span class="badge ${STATUS_CLS[status] || 'muted'}">${label || tr(ctx, STATUS_TXT[status] || status)}</span>`;

export function card(title, body, { actions = null, cls = '', id = null, level = 2 } = {}) {
  const h = level === 3 ? html`<h3>${title}</h3>` : html`<h2>${title}</h2>`;
  return html`<section class="card ${cls}"${id ? raw(` id="${escAttr(id)}"`) : ''}>${title ? html`<header class="card-head">${h}${actions ? html`<div class="card-actions">${actions}</div>` : ''}</header>` : ''}<div class="card-body">${body}</div></section>`;
}

export function stat(label, value, { href = null, tone = '' } = {}) {
  const inner = html`<span class="stat-value">${value}</span><span class="stat-label">${label}</span>`;
  return href ? html`<a class="stat ${tone}" href="${href}">${inner}</a>` : html`<div class="stat ${tone}">${inner}</div>`;
}

export const pageHead = (title, { sub = null, actions = null, back = null } = {}) =>
  html`<div class="page-head">${back ? html`<a class="back" href="${back[0]}">← ${back[1]}</a>` : ''}<div class="page-title"><h1>${title}</h1>${actions ? html`<div class="page-actions">${actions}</div>` : ''}</div>${sub ? html`<p class="sub">${sub}</p>` : ''}</div>`;

export const notice = (text, tone = 'info') => html`<div class="notice ${tone}" role="${tone === 'error' ? 'alert' : 'status'}">${text}</div>`;

export const dueText = (iso) => (iso ? html`<span title="${fmtDateTime(iso)}">${fmtDateTime(iso)} <span class="rel">(${relDays(iso)})</span></span>` : '—');

export function tabs(items, active, { label = 'Sections' } = {}) {
  return html`<nav class="tabs" aria-label="${label}">${items.map(([key, label, href]) => html`<a href="${href}" class="${key === active ? 'active' : ''}"${key === active ? raw(' aria-current="page"') : ''}>${label}</a>`)}</nav>`;
}

export function pager(base, page, hasNext) {
  if (page <= 1 && !hasNext) return '';
  const sep = base.includes('?') ? '&' : '?';
  return html`<nav class="pager" aria-label="Pages">${page > 1 ? html`<a href="${base}${sep}page=${page - 1}">← Newer</a>` : html`<span></span>`}${hasNext ? html`<a href="${base}${sep}page=${page + 1}">Older →</a>` : ''}</nav>`;
}

/** Where a line comes from: the file it is in, the page, and the row or clause. */
export const cite = (c) => html`<span class="cite" title="${c.quote || ''}">${c.file ? html`<span class="cite-file">${c.file}</span> · ` : ''}p.${c.page} · ${c.ref}</span>`;

/** Text only screen readers hear (e.g. what a coloured dot means). */
export const srOnly = (text) => html`<span class="sr-only">${text}</span>`;

/** True when an ISO timestamp is already in the past. */
export const isPast = (iso) => !!iso && new Date(iso).getTime() < clock.now().getTime();

/** Whole IST calendar days from today to an ISO date or "YYYY-MM-DD" (negative = in the past). */
export const daysFromToday = (iso) => (iso ? istDayIndex(String(iso).length === 10 ? `${iso}T00:00:00+05:30` : iso) - istDayIndex(clock.now()) : null);

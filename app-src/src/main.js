// The /app console. Reads the escrow straight from Stellar testnet in the browser; signs with
// Freighter. No backend and no keys here: the contract decides, the wallet signs.
import { Buffer } from 'buffer';
import { TESTNET, arg, checksFor, contractError, createEscrow, recentEvents, statusOf, unitsToUsdc } from '@ctp/core';
import { buyerNew, blankDraft, checkStep, clearDraft, example, loadDraft, purchaseOrder, saveDraft, toNewOrder, totals } from './buyer-new.js';
import { dashboard } from './dashboard.js';
import { peoplePage, readPeople } from './people.js';
import { ROLES, shell } from './shell.js';
import { store } from './util.js';
import * as wallet from './wallet.js';

globalThis.Buffer ??= Buffer;

const reader = createEscrow({ ...TESTNET });
const signer = createEscrow({ ...TESTNET, sign: wallet.sign });

const state = {
  orders: [],
  events: [],
  selected: null,
  error: null,
  loading: true,
  updatedAt: null,
  explorer: TESTNET.explorer,
  escrow: TESTNET.escrow,
  agent: TESTNET.readAccount,
  agentListed: false,
  admin: null,
  wallet: { address: null, onTestnet: true, role: null, supplier: null, busy: false },
  guideHidden: store.get('ctp.stellar.guide.hidden', false),
  draft: loadDraft(),
  formError: null,
  checking: false,
  review: null,
  signing: false,
  created: null,
  people: null,
  flash: null,
};

// ---------- routing: #/role/page ----------
function route() {
  const [, role = 'buyer', page = ''] = (location.hash || '').split('/');
  return ROLES[role] ? { role, page } : { role: 'buyer', page: '' };
}

const root = document.getElementById('root');
function paint() {
  const r = route();
  let content;
  if (r.role === 'buyer' && r.page === 'new') content = buyerNew(state);
  else if (r.role === 'buyer' && r.page === 'orders') content = dashboard(state, { title: 'Orders', only: 'orders' });
  else if (r.role === 'buyer' && r.page === 'people') content = peoplePage(state);
  else if (r.role === 'agent') content = dashboard(state, { title: 'Agent', only: 'agent' });
  else content = dashboard(state);
  // Keep the caret where it was if a field had focus (repaints happen on clicks and chain reads).
  const focus = document.activeElement?.dataset?.f || document.activeElement?.dataset?.k ? document.activeElement : null;
  const key = focus ? `${focus.dataset.f ?? ''}|${focus.dataset.line ?? ''}|${focus.dataset.k ?? ''}` : null;
  const caret = focus?.selectionStart;
  root.innerHTML = shell(state, r, content);
  if (key) {
    const [f, line, k] = key.split('|');
    const el = root.querySelector(f ? `[data-f="${f}"]` : `[data-line="${line}"][data-k="${k}"]`);
    if (el) {
      el.focus();
      try {
        if (caret != null) el.setSelectionRange(caret, caret);
      } catch {
        /* date inputs have no caret */
      }
    }
  }
}

// ---------- chain reads ----------
async function load() {
  state.loading = true;
  try {
    const orders = await reader.orders();
    state.orders = await Promise.all(
      orders.map(async (o) => {
        const preview = o.paid || o.refunded ? null : await reader.preview(o.id).catch(() => null);
        return { ...o, preview, checks: checksFor(o, preview), status: statusOf(o, preview) };
      }),
    );
    const cfg = await reader.config();
    state.admin = cfg.admin;
    state.nextId = cfg.next_order_id;
    state.agentListed = await reader.isAgent(state.agent).catch(() => false);
    state.events = await recentEvents(reader.server, TESTNET.escrow).catch(() => []);
    state.error = null;
    state.updatedAt = Date.now();
    if (state.selected == null) {
      const pick = [...state.orders].reverse().find((o) => !o.paid) ?? state.orders.at(-1);
      state.selected = pick?.id ?? null;
    }
    if (route().page === 'people' && !state.people) loadPeople();
  } catch (e) {
    state.error = String(e?.message ?? e);
  } finally {
    state.loading = false;
    paint();
  }
}

async function loadPeople() {
  if (!state.admin) return;
  state.people = await readPeople(reader, state.admin).catch(() => null);
  paint();
}

async function readWallet(w) {
  const role = await reader.signerRole(w.address).catch(() => null);
  const supplier = await reader.supplier(w.address).catch(() => null);
  state.wallet = { ...state.wallet, ...w, role, supplier, busy: false };
}

// ---------- the new-order steps ----------
async function next() {
  const d = state.draft;
  const err = checkStep(d, d.step, state.admin);
  if (err) return fail(err);
  state.checking = true;
  state.formError = null;
  paint();
  try {
    if (d.step === 0) {
      const s = await reader.supplier(d.supplier.trim());
      if (!s) return fail('That address isn’t a registered supplier on this escrow.');
    }
    if (d.step === 2) {
      const r = await reader.signerRole(d.receiver.trim());
      if (r !== 1) return fail('That receiver address isn’t listed as a receiver on this escrow.');
      if (d.approver.trim() && (await reader.signerRole(d.approver.trim())) !== 2) return fail('That approver address isn’t listed as an approver on this escrow.');
      if (!(await reader.isAgent(d.agent.trim()))) return fail('That agent isn’t listed on this escrow.');
    }
  } catch (e) {
    return fail(`Couldn’t check with Stellar. Try again. (${String(e?.message ?? e).slice(0, 80)})`);
  } finally {
    state.checking = false;
  }
  d.step += 1;
  saveDraft(d);
  state.formError = null;
  if (d.step === 3) dryRun();
  paint();
}

function fail(msg) {
  state.checking = false;
  state.formError = msg;
  paint();
}

/** Asks the contract, as the buyer, whether it would open this order. Nothing is signed or sent. */
async function dryRun() {
  state.review = { state: 'checking' };
  paint();
  try {
    const admin = state.admin ?? (state.admin = (await reader.config()).admin);
    const sim = await reader.simulate('create_order', [arg.newOrder(toNewOrder(state.draft))], admin);
    if (sim.ok) state.review = { state: 'ok' };
    else if (/balance/i.test(sim.error)) state.review = { state: 'no', text: 'the buyer’s USDC balance is too low for this order.' };
    else state.review = { state: 'no', error: contractError(sim.error), text: sim.error.split('\n')[0].slice(0, 140) };
  } catch (e) {
    state.review = { state: 'net', text: String(e?.message ?? e).slice(0, 100) };
  }
  paint();
}

async function signOrder() {
  const d = state.draft;
  state.signing = true;
  state.formError = null;
  paint();
  try {
    const res = await signer.createOrder(toNewOrder(d), state.wallet.address);
    const id = Number(res.value);
    state.created = { id, tx: res.hash, total: unitsToUsdc(totals(d).amount.toString()), draft: { ...d } };
    clearDraft();
    state.draft = blankDraft();
    state.selected = id;
    load();
  } catch (e) {
    const ce = contractError(e);
    state.formError = ce ? `The contract refused: ${ce.words} (#${ce.code}).` : /declin|reject|denied/i.test(String(e?.message)) ? 'You declined in Freighter. Nothing was sent.' : String(e?.message ?? e).slice(0, 160);
  } finally {
    state.signing = false;
    paint();
  }
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- events ----------
root.addEventListener('click', async (ev) => {
  const row = ev.target.closest('[data-order]');
  const act = ev.target.closest('[data-act]')?.dataset.act;
  if (row && !act) {
    state.selected = Number(row.dataset.order);
    return paint();
  }
  const d = state.draft;
  switch (act) {
    case 'refresh':
      return load();
    case 'guide':
      state.guideHidden = !state.guideHidden;
      store.set('ctp.stellar.guide.hidden', state.guideHidden);
      return paint();
    case 'flash-x':
      state.flash = null;
      return paint();
    case 'connect':
      state.wallet.busy = true;
      paint();
      try {
        await readWallet(await wallet.connect());
      } catch (e) {
        state.wallet.busy = false;
        state.flash = e.message === 'NO_FREIGHTER' ? { kind: 'warn', text: 'Freighter isn’t installed in this browser.', href: 'https://www.freighter.app/' } : { kind: 'warn', text: `Freighter: ${e.message}` };
      }
      if (d.step === 3) dryRun();
      return paint();
    case 'example':
      example(d, d.step);
      saveDraft(d);
      state.formError = null;
      return paint();
    case 'add-line':
      d.lines.push({ item: '', qty: '', price: '' });
      saveDraft(d);
      return paint();
    case 'del-line':
      d.lines.splice(Number(ev.target.closest('[data-line]').dataset.line), 1);
      saveDraft(d);
      return paint();
    case 'next':
      return next();
    case 'back':
      d.step = Math.max(0, d.step - 1);
      state.formError = null;
      saveDraft(d);
      return paint();
    case 'goto':
      d.step = Number(ev.target.closest('[data-step]').dataset.step);
      state.formError = null;
      saveDraft(d);
      return paint();
    case 'sign':
      return signOrder();
    case 'po-draft':
      return download(`purchase-order-${state.nextId ?? 'draft'}.txt`, purchaseOrder(d, state.nextId ?? '(set on signing)', 'not yet signed', state.escrow));
    case 'po': {
      const c = state.created;
      return download(`purchase-order-${c.id}.txt`, purchaseOrder(c.draft, c.id, c.tx, state.escrow));
    }
    case 'open-order':
      state.selected = Number(ev.target.closest('[data-order]').dataset.order);
      state.created = null;
      return;
    case 'new-again':
      state.created = null;
      return paint();
    default:
  }
});

// Typing updates the draft without a repaint, so the caret never jumps. Totals update in place.
root.addEventListener('input', (ev) => {
  const t = ev.target;
  const d = state.draft;
  if (t.dataset.f) d[t.dataset.f] = t.value;
  else if (t.dataset.line != null) d.lines[Number(t.dataset.line)][t.dataset.k] = t.value;
  else return;
  saveDraft(d);
  const box = root.querySelector('[data-totals]');
  if (box) {
    const x = totals(d);
    box.querySelector('b').textContent = String(x.qty);
    box.querySelectorAll('b')[1].textContent = unitsToUsdc(x.amount.toString());
  }
});

window.addEventListener('hashchange', () => {
  state.formError = null;
  if (route().page === 'people' && !state.people) loadPeople();
  if (route().page === 'new' && state.draft.step === 3) dryRun();
  paint();
  window.scrollTo(0, 0);
});

paint();
load();
wallet.resume().then((w) => w && readWallet(w).then(paint)).catch(() => {});
setInterval(() => {
  if (document.visibilityState === 'visible' && !state.signing) load();
}, 20_000);

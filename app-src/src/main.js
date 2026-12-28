// The /app console. Reads the escrow straight from Stellar testnet in the browser; signs with
// any Stellar wallet (Varial, xBull, Lobstr, WalletConnect). No backend and no keys here: the contract decides, the wallet signs.
import { Buffer } from 'buffer';
import { Asset } from '@stellar/stellar-sdk';
import { TESTNET, arg, checksFor, createSendOut, deployEscrow, isTemplateEscrow, quoteFresh, quoteSendOut, runTour, sendOutStatus, show, sealHash, contractError, createEscrow, recentEvents, statusOf, unitsToUsdc } from '@ctp/core';
import { autoTitle, buyerNew, blankDraft, checkStep, clearDraft, example, loadDraft, purchaseOrder, saveDraft, toNewOrder, totals } from './buyer-new.js';
import { dashboard } from './dashboard.js';
import { withHistory } from './history.js';
import { sortOrders } from './orderlist.js';
import { archiveSent, formHints, lastFourMatch, readForm, allSends, saveSent, secondsLeft, sendPage, sendsCsv, sentRecord, transfersPage } from './sendout.js';
import { disputesPage } from './referee.js';
import { firstLoad, loadingPage, waitsFor } from './skeleton.js';
import { roleDashboard } from './roledash.js';
import { bagsToCount, judgePage } from './judge.js';
import { SETUP_EXAMPLE, escrowsPage, forgetEscrow, rememberEscrow, renameEscrow, shareLink } from './escrows.js';
import { CAST, peoplePage, readPeople } from './people.js';
import { countsPage, roleOn, sealKey } from './signer.js';
import { acceptPage, invoicesPage } from './supplier.js';
import { afterPaint, beforePaint } from './motion.js';
import { ROLES, shell } from './shell.js';
import { nextStep } from './steps.js';
import { guideStartsShut, isCounter, isG, store } from './util.js';
import * as wallet from './wallet.js';
import { badCounter, canTouch, createTouchAccount, touchAccount, inviteLink, touchInUse, touchSigner, useTouch, warmTouch } from './touch.js';

globalThis.Buffer ??= Buffer;

// Which escrow is open: ?escrow=C… in the link, else the last one opened here, else the demo.
const fromLink = new URLSearchParams(location.search).get('escrow');
const orderFromLink = Number(new URLSearchParams(location.search).get('order')) || null;
const startEscrow = [fromLink, store.get('ctp.stellar.escrow.open')].find((e) => e && /^C[A-Z2-7]{55}$/.test(e)) ?? TESTNET.escrow;
let reader = createEscrow({ ...TESTNET, escrow: startEscrow });
let signer = createEscrow({ ...TESTNET, escrow: startEscrow, sign: wallet.sign });

const state = {
  orders: [],
  liveEvents: [],
  events: withHistory(startEscrow, []),
  eventsCursor: null,
  eventsError: null,
  selected: orderFromLink,
  bookFocus: orderFromLink,
  error: null,
  loading: true,
  updatedAt: null,
  explorer: TESTNET.explorer,
  escrow: startEscrow,
  demoEscrow: TESTNET.escrow,
  escrowInfo: null,
  agent: TESTNET.readAccount,
  agentListed: false,
  admin: null,
  wallet: { address: null, onTestnet: true, role: null, supplier: null, busy: false },
  guideHidden: store.get('ctp.stellar.guide.hidden', guideStartsShut()),
  draft: loadDraft(),
  formError: null,
  checking: false,
  review: null,
  signing: false,
  created: null,
  people: null,
  flash: null,
  notes: {},
  inputs: {},
  busy: null,
  done: null, // the signing button that just got its confirmation
  invCheck: {},
  picking: false,
  lists: {},
  send: null,
  earnings: { address: TESTNET.earnAddress, usdc: null },
  tour: { running: false, started: null, steps: [], result: null, error: null },
};

// ---------- routing: #/role/page ----------
function route() {
  const [, role = 'buyer', page = ''] = (location.hash || '').split('/');
  return ROLES[role] ? { role, page } : { role: 'buyer', page: '' };
}

const root = document.getElementById('root');
function paint() {
  if (state.picking) return;
  const r = route();
  let content;
  const wait = r.page !== 'escrows' && firstLoad(state) ? waitsFor(r) : null;
  if (wait) content = loadingPage(state, ...wait);
  else if (r.role === 'buyer' && r.page === 'new') content = buyerNew(state);
  else if (r.role === 'buyer' && r.page === 'orders') content = dashboard(state, { title: 'Orders', only: 'orders' });
  else if (r.role === 'buyer' && r.page === 'people') content = peoplePage(state);
  else if (r.page === 'escrows') content = escrowsPage(state);
  else if (r.role === 'supplier' && r.page === 'accept') content = acceptPage(state);
  else if (r.role === 'supplier' && r.page === 'invoices') content = invoicesPage(state);
  else if (r.role === 'supplier' && r.page === 'send') content = sendPage(state);
  else if (r.role === 'supplier' && r.page === 'transfers') content = transfersPage(state);
  else if (r.role === 'signer' && ['counts', 'touch'].includes(r.page)) content = countsPage(state, { bare: r.page === 'touch' });
  else if (r.role === 'referee' && r.page === 'disputes') content = disputesPage(state);
  else if (r.role === 'judge') content = judgePage(state);
  else if (['supplier', 'signer', 'referee'].includes(r.role) && !r.page) content = roleDashboard(state, r.role);
  else if (r.role === 'agent') content = dashboard(state, { title: 'Agent', only: 'agent' });
  else content = dashboard(state);
  // Keep the caret where it was if a field had focus (repaints happen on clicks and chain reads).
  const byId = document.activeElement?.dataset?.in ? document.activeElement.id : null;
  const focus = document.activeElement?.dataset?.f || document.activeElement?.dataset?.k ? document.activeElement : null;
  const key = focus ? `${focus.dataset.f ?? ''}|${focus.dataset.line ?? ''}|${focus.dataset.k ?? ''}` : null;
  const caret = focus?.selectionStart;
  const was = beforePaint(root);
  root.innerHTML = shell(state, r, content);
  afterPaint(root, was);
  if (byId) {
    const el = document.getElementById(byId);
    if (el) {
      el.focus();
      el.setSelectionRange?.(el.value.length, el.value.length);
    }
  }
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
/** The orders first: the page shows as soon as they land. Everything slower fills in behind it. */
async function load() {
  state.loading = true;
  const from = state.escrow;
  const chain = reader;
  try {
    const cfg = await chain.config();
    // A paid or refunded order never changes again, so it is read once.
    const closed = new Map((state.ordersOf === from ? state.orders : []).filter((o) => o.paid || o.refunded).map((o) => [o.id, o]));
    const one = async (id) => {
      if (closed.has(id)) return closed.get(id);
      const [o, p] = await Promise.all([chain.getOrder(id), chain.preview(id).catch(() => null)]);
      const preview = o.paid || o.refunded ? null : p;
      return { ...o, preview, checks: checksFor(o, preview), status: statusOf(o, preview) };
    };
    const [orders, listed] = await Promise.all([
      Promise.all(Array.from({ length: cfg.next_order_id - 1 }, (_, i) => one(i + 1))),
      chain.isAgent(state.agent).catch(() => false),
    ]);
    if (from !== state.escrow) return;
    Object.assign(state, { ordersOf: from, orders, admin: cfg.admin, token: cfg.token, nextId: cfg.next_order_id, agentListed: listed });
    if (!state.escrowInfo || state.escrowInfo.id !== from) {
      state.escrowInfo = { id: from, admin: cfg.admin, template: null };
      isTemplateEscrow(chain.server, from).then((t) => {
        if (state.escrowInfo?.id === from) Object.assign(state.escrowInfo, { template: t, checked: true });
        paint();
      });
    }
    state.error = null;
    state.updatedAt = Date.now();
    if (state.selected == null) {
      state.selected = sortOrders(state.orders)[0]?.id ?? null;
    }
    if (route().page === 'people' && !state.people) loadPeople();
    loadEvents();
    loadEarnings(chain);
  } catch (e) {
    if (from === state.escrow) state.error = String(e?.message ?? e);
  } finally {
    if (from === state.escrow) state.loading = false;
    paint();
  }
}

/** First time: scans the node's window, a slice per call. After that: only what is new. One at a time. */
let eventsOf = null;
let eventsAgain = false;
async function loadEvents() {
  const from = state.escrow;
  if (eventsOf === from) return void (eventsAgain = true);
  eventsOf = from;
  eventsAgain = false;
  const first = state.eventsCursor == null;
  const was = state.eventsError;
  let fresh = [];
  try {
    const r = await recentEvents(reader.server, from, { from: state.eventsCursor });
    if (from !== state.escrow) return;
    fresh = r.events;
    state.liveEvents = [...fresh, ...state.liveEvents].slice(0, 30);
    state.events = withHistory(from, state.liveEvents);
    state.eventsCursor = r.next ?? state.eventsCursor;
    state.eventsError = null;
  } catch (e) {
    if (from !== state.escrow) return;
    state.eventsError = String(e?.message ?? e).slice(0, 140);
  } finally {
    if (eventsOf === from) eventsOf = null;
  }
  if (first || fresh.length || was !== state.eventsError) paint();
  if (eventsAgain) loadEvents();
}

async function loadEarnings(chain) {
  if (!TESTNET.earnAddress) return;
  const b = await chain.server.getAssetBalance(TESTNET.earnAddress, new Asset('USDC', TESTNET.usdcIssuer)).catch(() => null);
  const usdc = b?.balanceEntry ? unitsToUsdc(b.balanceEntry.amount) : state.earnings.usdc;
  if (usdc === state.earnings.usdc) return;
  state.earnings.usdc = usdc;
  paint();
}

async function loadPeople() {
  if (!state.admin) return;
  state.people = await readPeople(reader, state.admin).catch(() => null);
  paint();
}

async function readWallet(w) {
  if (state.escrow !== TESTNET.escrow) rememberEscrow(w.address, state.escrow);
  const role = await reader.signerRole(w.address).catch(() => null);
  const supplier = await reader.supplier(w.address).catch(() => null);
  state.wallet = { ...state.wallet, ...w, role, supplier, busy: false, silent: false };
}

// ---------- the new-order steps ----------
async function next() {
  const d = state.draft;
  const err = checkStep(d, d.step, state.admin);
  if (err) return fail(err);
  state.checking = true;
  state.formError = null;
  state.toList = null;
  paint();
  try {
    if (d.step === 0) {
      const s = await reader.supplier(d.supplier.trim());
      if (!s) return fail('That address isn’t a registered supplier on this escrow.');
    }
    if (d.step === 2) {
      for (const [account, role, name] of [[d.receiver.trim(), 1, 'receiver'], [d.approver.trim(), 2, 'approver']]) {
        if (!account) continue;
        const has = await reader.signerRole(account);
        if (has === role) continue;
        const no = await badCounter(reader.server, account);
        if (no) return fail(no);
        // Listing is the admin's call. Never swap a role someone already holds.
        if (has == null && state.wallet.address === state.admin) state.toList = { account, role };
        return fail(`That ${name} address isn’t listed as ${role === 1 ? 'a receiver' : 'an approver'} on this escrow.${!state.wallet.address ? ' Connect the buyer’s wallet, then press Next to list it.' : has == null && !state.toList ? ' Only the buyer can list it.' : ''}`);
      }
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
    const order = toNewOrder(state.draft);
    const sim = await reader.simulate('create_order', [arg.newOrder(order)], admin);
    if (!sim.ok) sim.error = await reader.explainCreate(sim.error, order, admin);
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
    state.formError = ce ? `The contract refused: ${ce.words} (#${ce.code}).` : /declin|reject|denied/i.test(String(e?.message)) ? 'You declined in your wallet. Nothing was sent.' : String(e?.message ?? e).slice(0, 160);
  } finally {
    state.signing = false;
    paint();
  }
}

/** Opens another escrow: new reader and signer, a fresh read, the link updated to share. */
function switchEscrow(id) {
  if (!/^C[A-Z2-7]{55}$/.test(id)) return;
  reader = createEscrow({ ...TESTNET, escrow: id });
  signer = createEscrow({ ...TESTNET, escrow: id, sign: wallet.sign });
  Object.assign(state, { escrow: id, escrowInfo: null, orders: [], liveEvents: [], events: withHistory(id, []), eventsCursor: null, eventsError: null, selected: null, lists: {}, send: null, people: null, admin: null, token: null, notes: {} });
  store.set('ctp.stellar.escrow.open', id);
  const u = new URL(location.href);
  if (id === TESTNET.escrow) u.searchParams.delete('escrow');
  else u.searchParams.set('escrow', id);
  history.replaceState(null, '', u);
  state.flash = { kind: 'ok', text: id === TESTNET.escrow ? 'Opened the demo escrow.' : `Opened escrow ${id.slice(0, 4)}…${id.slice(-4)}.` };
  paint();
  load();
  if (state.wallet.address) readWallet(state.wallet).then(paint);
}

/** Runs one signed call for an order card; the result shows on that card. */
/** Who signs a count: the phone's passkey for a fingerprint account, the wallet for any other. */
const counting = (me) => (me.startsWith('C') ? touchSigner(state.escrow) : signer);

async function run(key, fn, okText) {
  state.busy = key;
  state.notes[key] = null;
  paint();
  try {
    const res = await fn();
    state.notes[key] = { kind: 'ok', text: okText };
    state.flash = { kind: 'ok', text: okText, href: `${TESTNET.explorer}/tx/${res.hash}`, hrefText: 'See the transaction' };
    // Stellar has confirmed it: let the button say so before the card moves on to the next step.
    await showDone(() => (state.done = key));
    await load();
  } catch (e) {
    const ce = contractError(e);
    const text = ce ? `The contract refused: ${ce.words} (#${ce.code}).` : /declin|reject|denied/i.test(String(e?.message)) ? 'You declined in your wallet. Nothing was sent.' : String(e?.message ?? e).slice(0, 160);
    state.notes[key] = { kind: ce ? 'no' : 'warn', text };
  } finally {
    state.busy = state.done = null;
    paint();
  }
}

/** Shows a button's done state for a moment. */
async function showDone(mark) {
  mark();
  paint();
  await new Promise((r) => setTimeout(r, 1200));
}

// ---------- a paid supplier sends its USDC to another chain ----------
const sendOut = createSendOut({ ...TESTNET, sign: wallet.sign });

function openSend(o) {
  // No chain is picked for them: a default is how money ends up on the wrong one.
  state.send = { order: o.id, chain: null, to: '', quote: null, from: state.wallet.address, balance: null, busy: null, error: null };
  Object.assign(state.inputs, { 'send-amount': show(o.amount), 'send-to': '', 'send-last4': '' });
  sendOut
    .balance(state.wallet.address)
    .then((b) => {
      if (state.send?.order !== o.id) return;
      state.send.balance = b;
      // Offer what the wallet still holds when that's less than this order paid.
      if (b < BigInt(o.amount) && state.inputs['send-amount'] === show(o.amount)) state.inputs['send-amount'] = show(b);
      paint();
    })
    .catch(() => {});
}

async function previewSend() {
  const s = state.send;
  const f = s.quote ? { ok: true, units: s.quote.amount, dest: { address: s.to } } : readForm(state);
  if (!f.ok || s.busy) return;
  Object.assign(s, { busy: 'quote', error: null, from: state.wallet.address });
  paint();
  try {
    s.quote = await quoteSendOut({ chain: s.chain, amount: f.units });
    s.to = f.dest.address;
    state.inputs['send-last4'] = '';
  } catch (e) {
    s.error = sendWords(e);
  }
  s.busy = null;
  paint();
}

const sendWords = (e) => {
  const m = String(e?.message ?? e);
  return /declin|reject|denied|cancel/i.test(m) ? 'You declined in your wallet. Nothing was sent.' : /failed to fetch|fetch failed|network/i.test(m) ? 'The network didn’t answer. Nothing was sent; try again.' : m.slice(0, 180);
};

async function goSend() {
  const s = state.send;
  const { escrow } = state;
  const from = state.wallet.address;
  if (s.busy || !s.quote || !lastFourMatch(state)) return;
  if (from !== s.from || !state.wallet.onTestnet) {
    s.error = from !== s.from ? 'Your wallet changed since the preview. Go back and check again.' : 'Switch your wallet to Testnet first.';
    return paint();
  }
  if (sentRecord(escrow, s.order)) return paint(); // sent from another tab
  let sent = null;
  s.error = null;
  try {
    if ((await sendOut.allowance(from)) < s.quote.amount) {
      state.busy = s.busy = 'approve';
      paint();
      await sendOut.approve(from, s.quote);
    }
    state.busy = s.busy = 'burn';
    if (!quoteFresh(s.quote)) {
      const again = await quoteSendOut({ chain: s.quote.chain, amount: s.quote.amount });
      const dearer = again.fee > s.quote.fee;
      s.quote = again;
      if (dearer) {
        s.error = 'Circle’s fee went up while you were signing. Nothing was sent; check the new price.';
        return;
      }
    }
    paint();
    const q = s.quote;
    await sendOut.burn(from, q, s.to, {
      // Saved the moment the network has it, so a closed page or a slow answer can't lead to sending twice.
      onSent: (hash) => {
        sent = { chain: q.chain, to: s.to, amount: String(q.amount), receives: String(q.receives), burnTx: hash, state: 'attesting', at: Date.now() };
        saveSent(escrow, s.order, sent);
      },
    });
  } catch (e) {
    if (sent && /failed on-chain/.test(String(e?.message))) {
      saveSent(escrow, s.order, null);
      s.error = 'Stellar refused the transfer. Nothing left your wallet.';
    } else if (!sent) s.error = sendWords(e);
  } finally {
    state.busy = s.busy = null;
    paint();
  }
}

/** Follows every transfer that's on its way, while the send page or the log is open. */
async function pollSend() {
  if (!['send', 'transfers'].includes(route().page) || document.visibilityState !== 'visible') return;
  const { escrow } = state;
  let changed = false;
  for (const r of allSends(state).filter((x) => !x.destTx)) {
    // A transaction is only valid for a minute: one Stellar still doesn't know after three never left.
    const age = Date.now() - r.at;
    if (r.state === 'attesting' && age > 180_000 && age < 3_600_000) {
      const tx = await reader.server.getTransaction(r.burnTx).catch(() => null);
      if (tx?.status === 'NOT_FOUND' || tx?.status === 'FAILED') {
        saveSent(escrow, r.order, null);
        if (state.send?.order === r.order) Object.assign(state.send, { quote: null, error: 'That transfer never reached Stellar. Nothing left your wallet; you can send again.' });
        changed = true;
        continue;
      }
    }
    const st = await sendOutStatus({ hash: r.burnTx, chain: r.chain }).catch(() => null);
    if (!st || (st.state === r.state && !st.tx)) continue;
    const { order, title, ...rec } = r;
    saveSent(escrow, order, { ...rec, state: st.state, destTx: st.tx ?? null });
    changed = true;
  }
  if (changed && escrow === state.escrow) paint();
}
setInterval(pollSend, 5000);
setInterval(() => {
  const el = root.querySelector('[data-ttl]');
  if (!el || !state.send?.quote || state.send.busy) return;
  const left = secondsLeft(state.send.quote);
  if (left) el.textContent = `${left} s`;
  else if (el.textContent !== 'expired') paint();
}, 1000);

const orderOf = (ev) => state.orders.find((o) => o.id === Number(ev.target.closest('[data-order]').dataset.order));

function randomSalt() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Judge mode: runs the tour and repaints as each step lands. */
async function startTour({ touch = false } = {}) {
  const t = state.tour;
  Object.assign(t, { running: true, touch, started: Date.now(), steps: [], result: null, error: null, elapsed: 0, ask: null, bags: 0 });
  state.inputs['tour-qty'] = '';
  const tick = setInterval(() => {
    t.elapsed = Math.round((Date.now() - t.started) / 1000);
    if (route().role === 'judge') {
      const el = root.querySelector('.form-h .hint');
      if (el) el.textContent = `${t.elapsed} s`;
    }
  }, 1000);
  paint();
  try {
    // The passkey comes first: phones only allow it right after the tap.
    const person = touch ? await judgeAsReceiver(t) : null;
    t.result = await runTour((s) => {
      t.steps.push(s);
      if (route().role === 'judge') paint();
    }, { person });
  } catch (e) {
    t.error = e?.stopped ? 'You stopped the tour. Nothing of yours was used.' : `The tour stopped: ${String(e?.message ?? e).slice(0, 160)} Press run to start again.`;
  } finally {
    clearInterval(tick);
    t.running = false;
    t.ask = null;
    t.elapsed = Math.round((Date.now() - t.started) / 1000);
    paint();
  }
}

/** The judge takes the receiver's place in the tour, with their own fingerprint account. */
async function judgeAsReceiver(t) {
  const address = touchAccount() ?? (await createTouchAccount()).address;
  t.bags = bagsToCount();
  // Shows a question in the page and waits until its button has signed and landed.
  const ask = (kind, about) => new Promise((done, stop) => {
    t.ask = { kind, ...about, done, stop, busy: false, note: null };
    paint();
    document.getElementById('tour-ask')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
  return { address, qty: t.bags, seal: (o) => ask('count', { ...o, address }), unseal: (o) => ask('unseal', { ...o, address }) };
}

/** The judge pressed Seal or Unseal: sign it with a touch, then let the tour go on. */
async function answerTour() {
  const a = state.tour.ask;
  if (!a || a.busy) return;
  const raw = String(state.inputs['tour-qty'] ?? '').trim();
  if (a.kind === 'count' && !/^[1-9]\d{0,3}$/.test(raw)) {
    a.note = 'Type how many bags you see.';
    return paint();
  }
  a.busy = true;
  a.note = null;
  paint();
  try {
    const by = touchSigner(a.escrow);
    if (a.kind === 'count') {
      const qty = Number(raw);
      a.salt ??= randomSalt();
      const r = await by.commitCount(a.address, a.id, sealHash(a.id, 0, a.address, qty, a.salt));
      await showDone(() => (a.confirmed = true));
      state.tour.ask = null;
      a.done({ qty, salt: a.salt, hash: r.hash });
    } else {
      const r = await by.revealCount(a.address, a.id, a.qty, a.salt);
      await showDone(() => (a.confirmed = true));
      state.tour.ask = null;
      a.done({ hash: r.hash });
    }
  } catch (e) {
    a.busy = false;
    a.note = String(e?.message ?? e).slice(0, 160);
  }
  paint();
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- events ----------
// A file picker can stay open a while; a repaint would swap its input out from under it,
// and the chosen file would land on a detached element. Hold repaints until it closes.
root.addEventListener('click', (ev) => {
  if (ev.target.matches?.('input[type="file"]')) state.picking = true;
}, true);
window.addEventListener('focus', () => setTimeout(() => (state.picking = false), 1500));

root.addEventListener('click', async (ev) => {
  if (state.menuOpen && !ev.target.closest('.em')) {
    state.menuOpen = false;
    paint();
  }
  const row = ev.target.closest('[data-order]');
  const act = ev.target.closest('[data-act]')?.dataset.act;
  if (row && !act) {
    const id = Number(row.dataset.order);
    state.selected = id;
    const step = row.classList.contains('row') || row.dataset.go ? nextStep(state.orders.find((o) => o.id === id) ?? {}) : null;
    if (step) {
      state.focusOrder = id;
      // hashchange paints and scrolls to the order's card; same page: fire it ourselves
      if (location.hash === step.href) window.dispatchEvent(new HashChangeEvent('hashchange'));
      else location.hash = step.href;
      return;
    }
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
    case 'copy-addr':
      try {
        await navigator.clipboard.writeText(state.wallet.address);
        state.flash = { kind: 'ok', text: 'Wallet address copied.' };
      } catch {
        state.flash = { kind: 'warn', text: state.wallet.address };
      }
      return paint();
    case 'touch-create':
    case 'touch-use':
      state.busy = 'touch';
      state.notes.touch = null;
      paint();
      try {
        if (act === 'touch-create') await createTouchAccount();
        useTouch(true);
        await readWallet({ address: touchInUse(), onTestnet: true, touch: true });
        if (act === 'touch-create') state.flash = { kind: 'ok', text: 'Ready. Send your address to whoever invited you.' };
      } catch (e) {
        state.notes.touch = { kind: 'warn', text: String(e?.message ?? e).slice(0, 160) };
      }
      state.busy = null;
      return paint();
    case 'touch-leave':
      // Keeps the counting account: the next visit offers it again.
      useTouch(false);
      state.wallet = { address: null, onTestnet: true, role: null, supplier: null, busy: false };
      return paint();
    case 'touch-share':
      try {
        if (navigator.share) await navigator.share({ text: state.wallet.address });
        else {
          await navigator.clipboard.writeText(state.wallet.address);
          state.flash = { kind: 'ok', text: 'Address copied.' };
        }
      } catch (e) {
        if (e?.name !== 'AbortError') state.flash = { kind: 'warn', text: state.wallet.address };
      }
      return paint();
    case 'copy-invite': {
      const link = inviteLink(state.escrow);
      try {
        await navigator.clipboard.writeText(link);
        state.flash = { kind: 'ok', text: 'Invite copied. They open it on their phone and send you their address.' };
      } catch {
        state.flash = { kind: 'warn', text: link };
      }
      return paint();
    }
    case 'list-counter': {
      const { account, role } = state.toList;
      await run('list', () => signer.write('add_signer', [arg.address(account), arg.role(role)], state.wallet.address), 'Listed. Press Next to go on.');
      const n = state.notes.list;
      state.formError = n?.kind === 'ok' ? null : n?.text ?? null;
      if (n?.kind === 'ok') state.toList = null;
      return paint();
    }
    case 'profile':
      if (state.wallet.touch) {
        location.hash = '#/signer/counts';
        return;
      }
      return wallet.profile();
    case 'connect':
      state.wallet.busy = true;
      paint();
      try {
        await readWallet({ ...(await wallet.connect()), touch: false });
        useTouch(false);
        followWallet();
      } catch (e) {
        state.wallet.busy = false;
        if (!/closed|cancel|reject|declin/i.test(e.message)) state.flash = { kind: 'warn', text: `Wallet: ${e.message}` };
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
    case 'rep-example': {
      const o = orderOf(ev);
      state.inputs[`rep-${o.id}`] = CAST.rep;
      return paint();
    }
    case 'rep-self': {
      // The supplier counts for itself at the gate: its own address is a valid rep.
      const o = orderOf(ev);
      state.inputs[`rep-${o.id}`] = o.supplier;
      state.notes[`accept-${o.id}`] = { kind: 'ok', text: 'You’ll count at the gate yourself, under Delivery signer → My counts.' };
      return paint();
    }
    case 'accept': {
      const o = orderOf(ev);
      const rep = String(state.inputs[`rep-${o.id}`] ?? '').trim();
      if (!isCounter(rep)) {
        state.notes[`accept-${o.id}`] = { kind: 'warn', text: 'Enter your rep’s Stellar address (G… for a wallet, C… for a fingerprint).' };
        return paint();
      }
      const no = await badCounter(reader.server, rep);
      if (no) {
        state.notes[`accept-${o.id}`] = { kind: 'warn', text: no };
        return paint();
      }
      return run(`accept-${o.id}`, () => signer.acceptOrder(state.wallet.address, o.id, { invoiceBy: o.invoice_by, referee: o.referee, rep }), `Order #${o.id} accepted. Your rep counts at the gate.`);
    }
    case 'rule': {
      const o = orderOf(ev);
      const ruling = Number(ev.target.closest('[data-ruling]').dataset.ruling);
      state.ruling = ruling;
      return run(`rule-${o.id}`, () => signer.rule(state.wallet.address, o.id, ruling), ruling === 1 ? `Order #${o.id}: ruled delivered. The supplier can be paid.` : `Order #${o.id}: refunded to the buyer.`);
    }
    case 'approve': {
      const o = orderOf(ev);
      return run(`approve-${o.id}`, () => signer.approveInvoice(state.wallet.address, o.id, o.invoice.invoice_hash, o.invoice.amount), `Invoice for order #${o.id} approved.`);
    }
    case 'get-paid': {
      // The supplier pulls the payment itself; the contract still runs all five checks.
      const o = orderOf(ev);
      const me = state.wallet.address;
      const receipt = await sha256Hex(new TextEncoder().encode(JSON.stringify({ order: o.id, invoice: o.invoice.invoice_hash, by: me, at: new Date().toISOString() })));
      return run(`pay-${o.id}`, () => signer.executePayment(me, o.id, receipt), `Order #${o.id} paid to your payout account.`);
    }
    case 'seal': {
      const o = orderOf(ev);
      const raw = String(state.inputs[`qty-${o.id}`] ?? '').trim();
      if (!/^\d+$/.test(raw)) {
        state.notes[`count-${o.id}`] = { kind: 'warn', text: 'Enter a whole number of units.' };
        return paint();
      }
      const me = state.wallet.address;
      if (!roleOn(o, me)) return;
      const salt = randomSalt();
      const seal = { order: o.id, round: o.recounts, signer: me, qty: Number(raw), salt, escrow: state.escrow };
      // Save first: if the browser closes after signing, the seal can still be unsealed.
      store.set(sealKey(state.escrow, o.id, o.recounts, me), seal);
      return run(`count-${o.id}`, () => counting(me).commitCount(me, o.id, sealHash(o.id, o.recounts, me, seal.qty, salt)), `Count sealed for order #${o.id}. Nobody can read it.`);
    }
    case 'unseal': {
      const o = orderOf(ev);
      const me = state.wallet.address;
      const seal = store.get(sealKey(state.escrow, o.id, o.recounts, me));
      if (!seal) return;
      return run(`count-${o.id}`, () => counting(me).revealCount(me, o.id, seal.qty, seal.salt), `Count unsealed for order #${o.id}.`);
    }
    case 'seal-file': {
      const o = orderOf(ev);
      const seal = store.get(sealKey(state.escrow, o.id, o.recounts, state.wallet.address));
      if (seal) download(`seal-order-${o.id}-${state.wallet.address.slice(0, 6)}.json`, JSON.stringify(seal, null, 2));
      return;
    }
    case 'switch-escrow':
      state.menuOpen = false;
      return switchEscrow(ev.target.closest('[data-id]').dataset.id);
    case 'menu':
      state.menuOpen = !state.menuOpen;
      return paint();
    case 'menu-close':
      state.menuOpen = false;
      return;
    case 'rename':
      state.renaming = ev.target.closest('[data-id]').dataset.id;
      state.inputs['esc-rename'] = undefined;
      state.removing = null;
      return paint();
    case 'rename-cancel':
      state.renaming = null;
      return paint();
    case 'rename-save': {
      const label = String(state.inputs['esc-rename'] ?? '').trim();
      if (label) renameEscrow(state.wallet.address, ev.target.closest('[data-id]').dataset.id, label.slice(0, 40));
      state.renaming = null;
      return paint();
    }
    case 'forget-ask':
      state.removing = ev.target.closest('[data-id]').dataset.id;
      state.copiedEscrow = null;
      state.renaming = null;
      return paint();
    case 'forget-cancel':
      state.removing = null;
      return paint();
    case 'copy-escrow': {
      const { id } = ev.target.closest('[data-id]').dataset;
      try {
        await navigator.clipboard.writeText(id);
        state.copiedEscrow = id;
      } catch {
        state.flash = { kind: 'warn', text: id };
      }
      return paint();
    }
    case 'forget-escrow': {
      const id = ev.target.closest('[data-id]').dataset.id;
      state.removing = null;
      forgetEscrow(state.wallet.address, id);
      if (id === state.escrow) return switchEscrow(state.demoEscrow);
      return paint();
    }
    case 'open-escrow': {
      const id = String(state.inputs['esc-open'] ?? '').trim();
      if (!/^C[A-Z2-7]{55}$/.test(id)) {
        state.flash = { kind: 'warn', text: 'That isn’t a contract address (it starts with C, 56 characters).' };
        return paint();
      }
      rememberEscrow(state.wallet.address, id, 'Opened by address');
      return switchEscrow(id);
    }
    case 'send-open':
    case 'send-more': {
      const o = orderOf(ev);
      if (act === 'send-more') archiveSent(state.escrow, o.id);
      openSend(o);
      state.focusOrder = o.id;
      if (location.hash === '#/supplier/send') return paint();
      location.hash = '#/supplier/send';
      return;
    }
    case 'sends-csv':
      return download('clear-to-pay-transfers.csv', sendsCsv(state));
    case 'send-chain':
      state.send.chain = ev.target.closest('[data-chain]').dataset.chain;
      return paint();
    case 'send-preview':
      return previewSend();
    case 'send-back':
      Object.assign(state.send, { quote: null, error: null });
      return paint();
    case 'send-go':
      return goSend();
    case 'feed-all':
      state.feedAll = !state.feedAll;
      return paint();
    case 'list-tab':
    case 'list-page':
    case 'list-open': {
      const b = ev.target.closest('[data-list]').dataset;
      const ui = state.lists[b.list];
      if (act === 'list-tab') Object.assign(ui, { tab: b.tab, page: 0, opened: undefined });
      else if (act === 'list-page') Object.assign(ui, { page: Number(b.page), opened: undefined });
      else {
        const row = ev.target.closest('[data-oid]');
        ui.opened = row.getAttribute('aria-expanded') === 'true' ? 0 : Number(b.oid);
      }
      return paint();
    }
    case 'tile-invoice': {
      state.selected = state.focusOrder = Number(ev.target.closest('[data-oid]').dataset.oid);
      if (location.hash === '#/supplier/invoices') window.dispatchEvent(new HashChangeEvent('hashchange'));
      else location.hash = '#/supplier/invoices';
      return;
    }
    case 'tile-history': {
      const id = Number(ev.target.closest('[data-oid]').dataset.oid);
      state.historyOrder = state.historyOrder === id ? null : id;
      return paint();
    }
    case 'tile-link': {
      const link = `${shareLink(state.escrow)}&order=${ev.target.closest('[data-oid]').dataset.oid}`;
      try {
        await navigator.clipboard.writeText(link);
        state.flash = { kind: 'ok', text: 'Link to this order copied.' };
      } catch {
        state.flash = { kind: 'warn', text: link };
      }
      return paint();
    }
    case 'copy-link':
      try {
        await navigator.clipboard.writeText(shareLink(state.escrow));
        state.flash = { kind: 'ok', text: 'Share link copied.' };
      } catch {
        state.flash = { kind: 'warn', text: shareLink(state.escrow) };
      }
      return paint();
    case 'deploy-escrow': {
      if (state.wallet.touch) {
        state.notes.deploy = { kind: 'warn', text: 'A fingerprint account only counts. Connect a wallet for this.' };
        return paint();
      }
      state.busy = 'deploy';
      state.notes.deploy = null;
      paint();
      try {
        const r = await deployEscrow({ admin: state.wallet.address, sign: wallet.sign, server: reader.server });
        rememberEscrow(state.wallet.address, r.escrow, String(state.inputs['esc-label'] ?? '').trim() || 'My escrow');
        state.busy = null;
        switchEscrow(r.escrow);
        state.flash = { kind: 'ok', text: 'Your escrow is live. Next: list your receiver, agent and supplier.', href: `${TESTNET.explorer}/tx/${r.hash}`, hrefText: 'See the transaction' };
        state.notes.setup = null;
      } catch (e) {
        state.busy = null;
        state.notes.deploy = { kind: 'warn', text: /declin|reject|denied/i.test(String(e?.message)) ? 'You declined in your wallet. Nothing was sent.' : String(e?.message ?? e).slice(0, 160) };
      }
      return paint();
    }
    case 'setup-example':
      Object.assign(state.inputs, SETUP_EXAMPLE);
      return paint();
    case 'setup-escrow': {
      const g = (k) => String(state.inputs[k] ?? '').trim();
      const receiver = g('su-receiver');
      const approver = g('su-approver');
      const agent = g('su-agent');
      const supplier = g('su-supplier');
      const bad = !isCounter(receiver) ? 'the receiver' : approver && !isCounter(approver) ? 'the approver' : agent && !isG(agent) ? 'the agent' : supplier && !isG(supplier) ? 'the supplier' : null;
      if (bad) {
        state.notes.setup = { kind: 'warn', text: `Check ${bad}’s address (56 characters).` };
        return paint();
      }
      const no = (await badCounter(reader.server, receiver)) ?? (approver ? await badCounter(reader.server, approver) : null);
      if (no) {
        state.notes.setup = { kind: 'warn', text: no };
        return paint();
      }
      const signers = [{ account: receiver, role: 1 }, ...(approver ? [{ account: approver, role: 2 }] : [])];
      return run('setup', () => signer.write('setup', [arg.signers(signers), arg.addresses(agent ? [agent] : []), arg.addresses(supplier ? [supplier] : [])], state.wallet.address), 'Listed. Your escrow is ready for its first order.');
    }
    case 'tour':
      return startTour();
    case 'tour-touch':
      return startTour({ touch: true });
    case 'tour-answer':
      return answerTour();
    case 'tour-stop':
      state.tour.ask?.stop(Object.assign(new Error('stopped'), { stopped: true }));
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
  if (t.dataset.in) {
    state.inputs[t.dataset.in] = t.value;
    if (t.id.startsWith('send-') && state.send) {
      const h = formHints(state);
      root.querySelectorAll('[data-hint]').forEach((el) => (el.innerHTML = h[el.dataset.hint]));
      const b = root.querySelector('[data-need]');
      if (b) b.disabled = Boolean(state.send.busy) || !(b.dataset.need === 'form' ? h.ok : lastFourMatch(state));
    }
    if (t.dataset.search) {
      state.lists[t.dataset.search] = { ...state.lists[t.dataset.search], page: 0, opened: undefined };
      paint();
    }
    return;
  }
  if (t.dataset.f) {
    d[t.dataset.f] = t.value;
    // Writing a title by hand keeps it; clearing it goes back to the one made from the lines.
    if (t.dataset.f === 'title') d.titleEdited = t.value.trim() !== '';
  } else if (t.dataset.line != null) {
    d.lines[Number(t.dataset.line)][t.dataset.k] = t.value;
    const box = root.querySelector('[data-f="title"]');
    if (box && !d.titleEdited) box.value = autoTitle(d);
  } else return;
  saveDraft(d);
  const box = root.querySelector('[data-totals]');
  if (box) {
    const x = totals(d);
    box.querySelector('b').textContent = String(x.qty);
    box.querySelectorAll('b')[1].textContent = unitsToUsdc(x.amount.toString());
  }
});

root.addEventListener('change', async (ev) => {
  const t = ev.target;
  state.picking = false;
  const file = t.files?.[0];
  if (!file) return;
  if (t.dataset.invFile) {
    const o = state.orders.find((x) => x.id === Number(t.dataset.invFile));
    try {
      const match = (await sha256Hex(await file.arrayBuffer())) === o.invoice.invoice_hash;
      state.invCheck[o.id] = { match, name: file.name };
    } catch (e) {
      state.invCheck[o.id] = { error: `Couldn’t read ${file.name}. Copy it to Downloads and pick it there.` };
    }
    return paint();
  }
  if (t.dataset.sealFile) {
    const o = state.orders.find((x) => x.id === Number(t.dataset.sealFile));
    const me = state.wallet.address;
    try {
      const seal = JSON.parse(await file.text());
      const ok = seal.order === o.id && seal.round === o.recounts && seal.signer === me && /^[0-9a-f]{64}$/.test(seal.salt);
      const mine = o.commits.find((c) => c.signer === me);
      if (!ok || !mine || sealHash(o.id, o.recounts, me, seal.qty, seal.salt) !== mine.hash) throw new Error('mismatch');
      store.set(sealKey(state.escrow, o.id, o.recounts, me), seal);
      state.notes[`count-${o.id}`] = { kind: 'ok', text: 'Seal loaded. It matches what you sealed on-chain.' };
    } catch {
      state.notes[`count-${o.id}`] = { kind: 'warn', text: 'That file isn’t your seal for this order and round.' };
    }
    return paint();
  }
});

window.addEventListener('hashchange', () => {
  state.formError = null;
  if (route().page === 'people' && !state.people) loadPeople();
  warmCounts();
  if (route().page === 'new' && state.draft.step === 3) dryRun();
  paint();
  const card = state.focusOrder != null && document.getElementById(`order-${state.focusOrder}`);
  if (card) {
    card.scrollIntoView({ block: 'center' });
    card.classList.add('focus');
  } else window.scrollTo(0, 0);
  state.focusOrder = null;
});

/** Phones only allow a passkey right after a tap, so the kit has to be loaded before it. */
function warmCounts() {
  const r = route().role;
  if ((r === 'signer' && (!state.wallet.address || state.wallet.touch)) || (r === 'judge' && canTouch())) warmTouch();
}

paint();
load();
warmCounts();
const touch = touchInUse();
(touch ? Promise.resolve({ address: touch, onTestnet: true, touch: true }) : wallet.resume())
  .then((w) => {
    if (!w) return;
    if (!w.touch) followWallet();
    return readWallet(w).then(paint);
  })
  .catch(() => {});

// Switching account in the wallet switches the page: the role card, gates and buttons follow.
let following = false;
function followWallet() {
  if (following) return;
  following = true;
  wallet.follow({ current: () => (state.wallet.touch ? {} : state.wallet), onSilent: (silent) => {
    if (Boolean(state.wallet.silent) === silent) return;
    state.wallet.silent = silent;
    paint();
  }, onChange: async (w) => {
    if (!state.wallet.address || state.wallet.touch) return;
    state.notes = {};
    await readWallet(w);
    state.flash = { kind: 'ok', text: `Switched to ${w.address.slice(0, 4)}…${w.address.slice(-4)}${w.onTestnet ? '' : ' (not on Testnet)'}.` };
    if (route().page === 'new' && state.draft.step === 3) dryRun();
    paint();
  }, onDisconnect: () => {
    if (state.wallet.touch) return;
    state.wallet = { address: null, onTestnet: true, role: null, supplier: null, busy: false };
    state.flash = { kind: 'ok', text: 'Wallet disconnected.' };
    paint();
  } });
}
setInterval(() => {
  if (document.visibilityState === 'visible' && !state.signing && !state.busy && !state.picking) load();
}, 20_000);

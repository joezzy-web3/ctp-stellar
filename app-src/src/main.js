// The /app console. Reads the escrow straight from Stellar testnet in the browser: no backend,
// nothing to trust but the chain. Signing (Freighter) arrives in the next step.
import { Buffer } from 'buffer';
import { TESTNET, checksFor, createEscrow, recentEvents, statusOf } from '@ctp/core';
import { render } from './view.js';

globalThis.Buffer ??= Buffer;

const esc = createEscrow({ ...TESTNET });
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
};

const root = document.getElementById('root');
const paint = () => {
  root.innerHTML = render(state);
};

async function load() {
  state.loading = true;
  try {
    const orders = await esc.orders();
    const withChecks = await Promise.all(
      orders.map(async (o) => {
        const preview = o.paid || o.refunded ? null : await esc.preview(o.id).catch(() => null);
        return { ...o, preview, checks: checksFor(o, preview), status: statusOf(o, preview) };
      }),
    );
    state.orders = withChecks;
    state.agentListed = await esc.isAgent(state.agent).catch(() => false);
    state.events = await recentEvents(esc.server, TESTNET.escrow).catch(() => []);
    state.error = null;
    state.updatedAt = Date.now();
    if (state.selected == null) {
      // Open on the order that most needs attention, else the newest.
      const pick = [...withChecks].reverse().find((o) => !o.paid) ?? withChecks.at(-1);
      state.selected = pick?.id ?? null;
    }
  } catch (e) {
    state.error = String(e?.message ?? e);
  } finally {
    state.loading = false;
    paint();
  }
}

root.addEventListener('click', (ev) => {
  const row = ev.target.closest('[data-order]');
  if (row) {
    state.selected = Number(row.dataset.order);
    paint();
    return;
  }
  if (ev.target.closest('[data-refresh]')) load();
});

paint();
load();
setInterval(() => {
  if (document.visibilityState === 'visible') load();
}, 20_000);

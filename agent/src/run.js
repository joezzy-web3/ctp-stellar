#!/usr/bin/env node
// The agent loop: no clicks. Every few seconds it looks at the orders it is named on, invoices
// the accepted ones from the invoice folder, and asks for payment once the contract would clear.
// Every step goes to agent-log.jsonl, the feed Judge mode shows.
//
//   npm run agent            run the loop
//   npm run agent -- --once  one pass, then exit
//   npm run whoami           show the agent's identity and mode
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { aiInfo, makeAi } from './ai.js';
import { createChain } from './chain.js';
import { loadConfig } from './config.js';
import { nextStep } from './decide.js';
import { explainPreview } from '@ctp/core';
import { makeTools } from './tools.js';

const cfg = loadConfig();
const chain = createChain(cfg);
const tools = makeTools(chain, cfg);
const args = new Set(process.argv.slice(2));

mkdirSync(cfg.dataDir, { recursive: true });
const logFile = join(cfg.dataDir, 'agent-log.jsonl');
function log(entry) {
  const line = { at: new Date().toISOString(), ...entry };
  appendFileSync(logFile, JSON.stringify(line) + '\n');
  return line;
}
// Order titles, so each line says what the order is for ("#4 Rice, 50 kg bag x10: …").
const titles = new Map();
function say(text, entry = {}) {
  const t = titles.get(entry.order_id);
  if (t) text = text.replace(/^#(\d+):/, `#$1 ${t}:`);
  console.log(`${new Date().toLocaleTimeString()}  ${text}`);
  log({ type: 'say', text, ...entry });
}

const aiMode = Boolean(cfg.ai.key);
const handleInvoiceAi = aiMode ? makeAi(cfg.ai, tools, { log }) : null;

async function scriptedInvoice(o) {
  const inv = tools.findInvoiceFor({ order_id: o.id });
  if (!inv) return say(`#${o.id}: waiting for an invoice naming PO #${o.id} in ${cfg.invoiceDir}`, { order_id: o.id });
  if (!inv.parsed.amount_usdc) return say(`#${o.id}: ${inv.name} has no USDC total; not submitting`, { order_id: o.id });
  if (!chain.canSign) return say(`#${o.id}: would submit ${inv.name} for ${inv.parsed.amount_usdc} USDC (read-only)`, { order_id: o.id });
  const r = await tools.submitInvoice({ order_id: o.id, file: inv.name, amount_usdc: inv.parsed.amount_usdc });
  if (r.submitted) say(`#${o.id}: submitted ${inv.name} for ${r.amount} (tx ${r.tx.slice(0, 8)}…)`, { order_id: o.id, result: r });
  else say(`#${o.id}: contract refused the invoice: ${r.error} (${r.why})`, { order_id: o.id, result: r });
}

const lastHeld = new Map();
async function pass() {
  const { next_order_id: next } = await chain.config();
  for (let id = 1; id < next; id++) {
    const o = await chain.getOrder(id);
    if (o.title) titles.set(id, o.title);
    const s = nextStep(o, chain.me);
    if (s.step === 'skip' || s.step === 'done') continue;
    if (s.step === 'wait') {
      if (lastHeld.get(id) !== s.why) say(`#${id}: waiting: ${s.why}`, { order_id: id });
      lastHeld.set(id, s.why);
      continue;
    }
    if (s.step === 'invoice') {
      if (aiMode && !chain.canSign) {
        say(`#${id}: needs an invoice; AI mode needs the agent's secret to submit (read-only)`, { order_id: id });
      } else if (aiMode) {
        say(`#${id}: reading the invoice with ${cfg.ai.model}`, { order_id: id });
        const r = await handleInvoiceAi(id);
        say(`#${id}: ${r.note || (r.submitted ? 'submitted' : 'did not submit')}`, { order_id: id, result: r });
      } else {
        await scriptedInvoice(o);
      }
      continue;
    }
    // step === 'check'
    const p = explainPreview(await chain.preview(id));
    if (p.verdict === 'Cleared' && !chain.canSign) {
      say(`#${id}: the contract would clear it; would ask for payment (read-only)`, { order_id: id });
    } else if (p.verdict === 'Cleared') {
      say(`#${id}: the contract would clear it; asking for payment`, { order_id: id });
      const r = await tools.requestPayment({ order_id: id });
      if (r.refused) say(`#${id}: refused: ${r.error} (${r.why})`, { order_id: id, result: r });
      else say(`#${id}: ${r.verdict}: ${r.amount} paid to the supplier's payout account (tx ${r.tx.slice(0, 8)}…)`, { order_id: id, result: r });
      lastHeld.delete(id);
    } else {
      const why = p.reasons.join('; ');
      if (lastHeld.get(id) !== why) say(`#${id}: held: ${why}`, { order_id: id, preview: p });
      lastHeld.set(id, why);
    }
  }
}

async function main() {
  const who = await tools.agentIdentity();
  const mode = aiMode
    ? `AI: ${cfg.ai.model} (${aiInfo(cfg.ai).attested ? 'private, attested enclave' : 'not attested: invoices leave the enclave'})`
    : 'scripted (no AI key set)';
  console.log(`Clear to Pay agent ${who.agent}`);
  console.log(`  escrow ${who.escrow}, listed by buyer: ${who.listed_by_buyer}, can sign: ${who.can_sign}`);
  console.log(`  mode ${mode}`);
  console.log(`  invoices from ${cfg.invoiceDir}, log ${logFile}`);
  log({ type: 'start', agent: who.agent, escrow: who.escrow, mode, can_sign: who.can_sign });
  if (args.has('--whoami')) return;
  if (!who.can_sign) console.log('  read-only: it reports what it would do and signs nothing.');
  for (;;) {
    try {
      await pass();
    } catch (e) {
      say(`pass failed: ${e.message}`);
    }
    if (args.has('--once')) return;
    await new Promise((r) => setTimeout(r, cfg.pollSecs * 1000));
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

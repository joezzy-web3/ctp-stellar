// GET /api/preclear?order=<id>[&escrow=<C…>][&invoice=<sha256 hex>]
//
// A paid pre-clear for other agents: "if this order were paid right now, would it clear, and if
// not, what stops it?" Read-only, straight from the escrow contract's own preview. Priced at
// $0.01 in testnet USDC over x402: an unpaid request gets 402 Payment Required with the terms,
// a paid one gets the answer. The facilitator settles the payment to our earnings address; this
// function holds no key and never moves money.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { paymentMiddleware, x402ResourceServer } from '@x402/hono';
import { ExactStellarScheme } from '@x402/stellar/exact/server';
import { StrKey } from '@stellar/stellar-sdk';
import { TESTNET, createEscrow, isTemplateEscrow, preclear } from '@ctp/core';

const NETWORK = 'stellar:testnet';
const PRICE = '$0.01';
const FACILITATOR = process.env.X402_FACILITATOR_URL || 'https://x402.org/facilitator';
const PAY_TO = process.env.CTP_EARN_ADDRESS || TESTNET.earnAddress;

const app = new Hono();
app.use('*', cors({ origin: '*', allowHeaders: ['PAYMENT-SIGNATURE', 'X-PAYMENT', 'Content-Type'], exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE', 'X-PAYMENT-RESPONSE'] }));

// Set up on the first request, not when the file loads: the library asks the facilitator for its
// terms as soon as it is set up, and a serverless host can pause an idle function mid-request.
let paid = null;
const payment = () =>
  (paid ??= paymentMiddleware(
    {
      'GET /api/preclear': {
        accepts: [{ scheme: 'exact', price: PRICE, network: NETWORK, payTo: PAY_TO, maxTimeoutSeconds: 120 }],
        description: 'Clear to Pay pre-clear: would this escrowed order clear if paid now, and what stops it',
        mimeType: 'application/json',
      },
    },
    new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR })).register(NETWORK, new ExactStellarScheme()),
  ));
app.use((c, next) => payment()(c, next));

app.get('/api/preclear', async (c) => {
  const order = Number(c.req.query('order'));
  const escrow = c.req.query('escrow') || TESTNET.escrow;
  const invoice = c.req.query('invoice');
  if (!Number.isInteger(order) || order < 1) return c.json({ error: 'order must be a whole number from 1' }, 400);
  if (!StrKey.isValidContract(escrow)) return c.json({ error: 'escrow must be a contract address (C…)' }, 400);
  if (invoice && !/^[0-9a-fA-F]{64}$/.test(invoice)) return c.json({ error: 'invoice must be a sha256 in hex' }, 400);
  try {
    const esc = createEscrow({ ...TESTNET, escrow });
    // Only answer for escrows running the Clear to Pay template, byte for byte. Anything else gets
    // an error, and an error is never charged: settlement only follows a successful answer.
    const template = escrow === TESTNET.escrow || (await isTemplateEscrow(esc.server, escrow));
    if (template === null) return c.json({ error: 'could not read that escrow’s code right now; nothing was charged, try again' }, 503);
    if (!template) {
      return c.json({ error: 'not a Clear to Pay escrow: its code is not the template, so no answer is sold for it' }, 422);
    }
    const answer = await preclear(esc, order, { invoiceHash: invoice || null });
    return c.json({ ...answer, verified_template: TESTNET.wasmHash, sold_by: 'Clear to Pay agent', price: PRICE, network: NETWORK });
  } catch (e) {
    return c.json({ error: `could not read that order: ${String(e?.message ?? e).slice(0, 120)}` }, 404);
  }
});

export const GET = (req) => app.fetch(req);
export const OPTIONS = (req) => app.fetch(req);

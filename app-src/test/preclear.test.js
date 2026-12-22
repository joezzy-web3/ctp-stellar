import test from 'node:test';
import assert from 'node:assert/strict';

test('the paid endpoint asks the facilitator only once a request arrives, then answers 402', async () => {
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    asked.push(String(u?.url ?? u));
    return Response.json({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'stellar:testnet', extra: { areFeesSponsored: true } }], extensions: [], signers: {} });
  };
  try {
    const { GET } = await import('../api/preclear.js');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(asked.length, 0);
    const res = await GET(new Request('https://x.test/api/preclear?order=1'));
    assert.equal(res.status, 402);
    const terms = JSON.parse(Buffer.from(res.headers.get('PAYMENT-REQUIRED'), 'base64').toString());
    assert.equal(terms.accepts[0].amount, '100000');
    assert.equal((await GET(new Request('https://x.test/api/preclear?order=2'))).status, 402);
    assert.equal(asked.length, 1);
  } finally {
    globalThis.fetch = real;
  }
});

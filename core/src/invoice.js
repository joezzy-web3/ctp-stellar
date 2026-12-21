// Invoice reading rules shared by the agent and the web app. Pure: no file or network access.

/** "10.00" USDC -> "100000000" (7 decimals), exact, no floating point. */
export function usdcToUnits(s) {
  const m = String(s).trim().replace(/,/g, '').match(/^(\d+)(?:\.(\d{1,7}))?$/);
  if (!m) throw new Error(`not a USDC amount: ${s}`);
  return (BigInt(m[1]) * 10_000_000n + BigInt((m[2] ?? '').padEnd(7, '0'))).toString();
}

export function unitsToUsdc(u) {
  const n = BigInt(u);
  const frac = (n % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return `${n / 10_000_000n}${frac ? '.' + frac.padEnd(2, '0') : '.00'}`;
}

/**
 * Scripted reading: the PO number and the total in USDC. Plain rules, no model.
 * A total line wins over any other USDC figure; with no total line, the last USDC figure counts.
 */
export function parseInvoice(text) {
  const po = text.match(/\bPO\s*(?:#|no\.?|number)?\s*:?\s*(\d+)/i);
  const total = text.match(/\btotal\b[^\n\d]*([\d,]+(?:\.\d+)?)\s*USDC/i);
  const all = [...text.matchAll(/([\d,]+(?:\.\d+)?)\s*USDC/gi)];
  const amount = total?.[1] ?? all.at(-1)?.[1];
  return {
    order_id: po ? Number(po[1]) : null,
    amount_usdc: amount ?? null,
    amount_units: amount ? usdcToUnits(amount) : null,
  };
}

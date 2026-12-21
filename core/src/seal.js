// Blind-count seals, byte for byte as the contract builds them (rules.rs commit_preimage):
import { Buffer } from 'buffer';
// "CTP-count/stellar-v1" || order_id u64 BE || round u8 || signer ScVal XDR || qty u64 BE || salt.
import { Address, hash } from '@stellar/stellar-sdk';

const TAG = Buffer.from('CTP-count/stellar-v1');
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};

export function sealPreimage(orderId, round, signer, qty, saltHex) {
  if (!/^[0-9a-f]{64}$/i.test(saltHex)) throw new Error('salt must be 32 bytes as 64 hex characters');
  return Buffer.concat([TAG, u64(orderId), Buffer.from([round]), Address.fromString(signer).toScVal().toXDR(), u64(qty), Buffer.from(saltHex, 'hex')]);
}

/** The 32-byte seal a counter commits, as hex. */
export function sealHash(orderId, round, signer, qty, saltHex) {
  return Buffer.from(hash(sealPreimage(orderId, round, signer, qty, saltHex))).toString('hex');
}

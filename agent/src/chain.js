// The agent's view of the escrow, on top of the shared core client. It signs only its own two
// calls, submit_invoice and execute_payment, with its own key. The secret never leaves here.
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { arg, createEscrow } from '@ctp/core';

export { normalizeOrder, slot } from '@ctp/core';

export function createChain({ rpcUrl, passphrase, escrow, agentAddress, agentSecret, server, pollMs = 1000 }) {
  const signer = agentSecret ? Keypair.fromSecret(agentSecret) : null;
  const me = signer ? signer.publicKey() : agentAddress;
  const sign = signer
    ? async (txXdr, { networkPassphrase }) => {
        const tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
        tx.sign(signer);
        return tx.toXDR();
      }
    : null;
  const esc = createEscrow({ rpcUrl, passphrase, escrow, source: me, sign, server, pollMs });

  async function write(method, args) {
    if (!signer) throw new Error('read-only: set CTP_AGENT_SECRET in agent/.env to let the agent sign');
    return esc.write(method, args, me);
  }

  return {
    me,
    canSign: Boolean(signer),
    escrow: esc.escrow,
    config: () => esc.config(),
    isAgent: (a = me) => esc.isAgent(a),
    getOrder: (id) => esc.getOrder(id),
    preview: (id) => esc.preview(id),
    async submitInvoice(id, invoiceHash, amount) {
      return write('submit_invoice', [arg.address(me), arg.u64(id), arg.bytes32(invoiceHash), arg.i128(amount)]);
    },
    async executePayment(id, receiptHash) {
      return write('execute_payment', [arg.address(me), arg.u64(id), arg.bytes32(receiptHash)]);
    },
  };
}

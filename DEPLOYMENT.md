# Testnet deployment

Every line below links to a real transaction on Stellar testnet. Judges can open each one.

| What | Value |
| --- | --- |
| Escrow contract | [`CBKOM7P5P2GSMTI22E3LUM2FPAZ7L3EQLWEQ43S7RGY7NT2Y4E7IYYDV`](https://stellar.expert/explorer/testnet/contract/CBKOM7P5P2GSMTI22E3LUM2FPAZ7L3EQLWEQ43S7RGY7NT2Y4E7IYYDV) |
| Wasm hash | `cb928b8d3ca1b8422a18a69a681c5f8aed5a7cc3cdddd3cfa3276daa983faf1d` (built with stellar-cli 30.1.0, soroban-sdk 30.1.0) |
| Token | Circle testnet USDC via its Stellar Asset Contract `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Hold on new payout accounts | 60 s on testnet (24 h with the `mainnet` feature) |

## The cast

| Role | Side | Address |
| --- | --- | --- |
| Buyer admin | Buyer | `GCU4VNU24LMRQO3W6FWTS7UDGPE2CV3LGJBEKHSWNGV5T6I6QBTE7G5E` |
| Receiver (gate counter) | Buyer | `GCDPDOIVRQYCABUZHWRQXKBVED5JQAGFFRW3Y32HQP637VPJB46R56PE` |
| Approver (optional second counter) | Buyer | `GBTBFVVDS4GJJO2N4SMPVWRPAIE3IHCF2O3TSPZGLFDSFLOZOODXMFV6` |
| Agent (submits invoices) | Buyer | `GBNUU46I3YBU2APXW7NRUINKG7VED2XOJDD7GUH7XCVY3X6TQADFLOYH` |
| Supplier (approves invoices, gets paid) | Supplier | `GDOZXEEIFQWJU3XXJBMH2IYCTC5IKHXSHG5FOWDN3VNUS77B4EYORAJ3` |
| Delivery rep (gate counter) | Supplier | `GD4ZH3A774JP4BF35GA5PLJEW5JCSLSNQ3O5M7SWFA77REQ7MT3M3DAS` |
| Referee (disputes only) | Neutral | `GCMBSU565DYDEJL7KCUF2IZVNUMCC6TWAY6L2KBDKBVRJWLCSLJOVVFH` |

**Each side picks its own counter.** The buyer lists its receiver in `setup`. The supplier names its rep when it accepts the order. The contract refuses a buyer that tries to list a supplier rep (`BadOrderSigners`), and a rep that belongs to the buyer's side (`BadRep`). A supplier that delivers in person names itself.

**Whoever pays never confirms their own delivery.** A company gives counting to a receiver. A solo buyer uses a second key of its own.

## Order #1: the full path

| Step | Who | Result | Tx |
| --- | --- | --- | --- |
| Deploy with constructor | Admin | Escrow live | [28732c01…](https://stellar.expert/explorer/testnet/tx/28732c0182fdffd41a41589d153adb52b3e2d8107df0750ec4abcf066f822340) |
| Setup | Admin | Receiver, approver, agent, supplier listed | [8a2cc63a…](https://stellar.expert/explorer/testnet/tx/8a2cc63a013f831658275532ef5964a312463f21c35ef5c072428ec5c483c0d7) |
| Create order (10 units, 10 USDC escrowed) | Admin | Order 1 | [1d1a632d…](https://stellar.expert/explorer/testnet/tx/1d1a632d4293446692ada21c294597f13beb612f668e40f2fad44554f1c0af6d) |
| Accept at the agreed date, name rep | Supplier | Accepted | [ec0b8ff1…](https://stellar.expert/explorer/testnet/tx/ec0b8ff1c9c21bedf78baef85dd78f30a67432e70fe2f13a7a4c62fea578a1c1) |
| Seal count | Receiver | Sealed | [fd6dae93…](https://stellar.expert/explorer/testnet/tx/fd6dae93ddf594047ec80a3e07a5bdc36003c40a9d8dfd1fa6b7f6d4b38d9315) |
| Seal count | Rep | Sealed | [9a100b8b…](https://stellar.expert/explorer/testnet/tx/9a100b8bf31a6b89c4b5bb09fa071b860ec65660c2abbf165f16da96fe95059f) |
| Unseal 10 | Receiver | Revealed | [927a478f…](https://stellar.expert/explorer/testnet/tx/927a478f0511b2c4fc74af58d2ca6a80b71fe74bfef878f60cc8470c49cd206e) |
| Unseal 10 | Rep | Revealed | [f08317e7…](https://stellar.expert/explorer/testnet/tx/f08317e7c206ff0702e1e6b5d9bd00181d5774e151f6c79c2e76764ab5447864) |
| Submit invoice (hash only) | Agent | Preview: Held, code 5 (no supplier approval) | [cac85a57…](https://stellar.expert/explorer/testnet/tx/cac85a5750f0d344bf4fafba9092e6998272c916b56d28549fdc88e80b659ce5) |
| Approve that exact invoice | Supplier | Preview: Cleared | [d5c0de53…](https://stellar.expert/explorer/testnet/tx/d5c0de5357e960963e4375d989d1747d5ce8c380678890c6369f4cbd5cbaddf9) |
| Second invoice for 15 USDC | Agent | Refused in simulation: `InvoiceExists` (#18), never sent | — |
| Execute payment | Agent | Cleared, 10 USDC to the supplier's payout account | [a40f9921…](https://stellar.expert/explorer/testnet/tx/a40f9921ce5b1785b5847444c26e99b1e77d042d7d7b2f2bd067f2dfdc7b1420) |

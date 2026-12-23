# Testnet deployment

Every line below links to a real transaction on Stellar testnet. Judges can open each one.

| What | Value |
| --- | --- |
| Escrow contract (current) | [`CBVDNU5TS4DDZ4HEQLZVBLL4KBNOQZZTAAUZUJZHSHVKVIIJAPFDGE7W`](https://stellar.expert/explorer/testnet/contract/CBVDNU5TS4DDZ4HEQLZVBLL4KBNOQZZTAAUZUJZHSHVKVIIJAPFDGE7W) |
| Wasm hash | `608007d5062dc5a6d36f2078d84c59a61ad764b505117798c6427df64f1d2544` (stellar-cli 30.1.0, soroban-sdk 30.1.0) |
| Deployed with `scripts/deploy-testnet.sh` | upload [d2af8d9b…](https://stellar.expert/explorer/testnet/tx/d2af8d9bffc0de42051e8997ed85d833236655ed380af4330f99fe02953e0e6b) · deploy [2370968b…](https://stellar.expert/explorer/testnet/tx/2370968bbd4a2730bf7536d5af45f94b03c331fd3a4a51401a0a91be33ebaabc) · setup [35513098…](https://stellar.expert/explorer/testnet/tx/35513098be9ddad8f7b32ba533dd3b65e785e4379a6b3eccf75238a9e1cddbd3) |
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

## Order #1 on the current escrow, counted by fingerprint

23 December 2026: 10 bags of rice, 10.00 USDC. The receiver was a person with a phone and no wallet. The supplier delivered in person, so it counted for its own side.

| Step | Who | Result | Tx |
| --- | --- | --- | --- |
| Accept | Supplier | Agrees the date, names itself to count its side | [d71f2c93…](https://stellar.expert/explorer/testnet/tx/d71f2c93d6f7f20c0459b1f6decbe23d262e582c10dcb59e103a808d5f3bbc02) |
| Count | Receiver, by fingerprint, from `CCPBCBMQBTFJGT2XQCJD3Q2FYHKWWUE5DHWNHHPK4GPFYCC364VRRTZF` | 10, sealed then unsealed | [the account's activity](https://stellar.expert/explorer/testnet/contract/CCPBCBMQBTFJGT2XQCJD3Q2FYHKWWUE5DHWNHHPK4GPFYCC364VRRTZF) |
| Count | Supplier, from its wallet | 10, sealed then unsealed | [63c1f1f5…](https://stellar.expert/explorer/testnet/tx/63c1f1f585efe62eab829c9811010be5dcbfc11c3ec9bbf02af82fd57d4307a8) · [d6d76a2d…](https://stellar.expert/explorer/testnet/tx/d6d76a2d960713e5c21ddfdf8066841c0b4c42d4020e02c5239b92ddfe62aaa6) |
| Submit invoice | Agent, asked from Claude | Fingerprint `29f9b0c6…` and 10.00 USDC on-chain | [c60405fc…](https://stellar.expert/explorer/testnet/tx/c60405fcb3ce54e16e0bccf6f7cec12d05ea229d1474d1c7f23fb08b48f3dbc1) |
| Ask to pay, too early | Agent | Dry run says Held: the supplier hasn't approved | nothing sent |
| Approve | Supplier | This invoice, this amount | [78848eec…](https://stellar.expert/explorer/testnet/tx/78848eec3c08bf47c9a3ee8990842046a613400b57c6dc7d2020d56951bb2b25) |
| Pay | Agent | Cleared: 10.00 USDC to the supplier's payout account | [5f55e51e…](https://stellar.expert/explorer/testnet/tx/5f55e51edecc072dcf6342824116c7d7eb3d4d0c2769bdad051fce63bb69078c) |

The same flow runs unattended on testnet in the [`live`](https://github.com/joezzy-web3/ctp-stellar/actions/workflows/live.yml) workflow, with software passkeys (`npm run touch-live` in `app-src`).

## Order #2, left open: waiting for the supplier

4 drums of palm oil, 8.00 USDC, due 31 January 2027. Both sides counted 4 and the invoice is filed. The supplier hasn't approved, so the money stays where it is, whoever asks. Made with `npm run demo-orders` in `core`.

| Step | Tx |
| --- | --- |
| Buyer locks 8.00 USDC | [bfd63de0…](https://stellar.expert/explorer/testnet/tx/bfd63de05d09bc612b5d75a2e3e79e2cad2f05e7cb2a5552f3f5a2c9507d7b25) |
| Supplier accepts | [c8d253d0…](https://stellar.expert/explorer/testnet/tx/c8d253d06a2077659e7ba293d12ef222cc45797d53d60488163005644b10419a) |
| Receiver seals | [4437b6b6…](https://stellar.expert/explorer/testnet/tx/4437b6b67a2e54556c89f306c3e94a25d60c0be65d2969d6904da771f2e1e1b6) |
| Rep seals | [ca2d3044…](https://stellar.expert/explorer/testnet/tx/ca2d30449e13a031a6ca46ae5dab5931000e0059ef9fada386b728725327673f) |
| Receiver unseals: 4 | [c037160d…](https://stellar.expert/explorer/testnet/tx/c037160d7c0be3b85b92801ef906828183399219c09282c708fd88bd1b02d616) |
| Rep unseals: 4 | [00f48823…](https://stellar.expert/explorer/testnet/tx/00f48823c608815598a68716e201d1adc7590ce5cd4a5a4e66c6414cffcde89d) |
| Agent submits the invoice | [d0e61532…](https://stellar.expert/explorer/testnet/tx/d0e61532b8c446daf022fccce39857a51decb7dab7c184ee3edac1777f5f4994) |

## Order #3, left open: waiting for the count

5 bags of cement, 5.00 USDC, due 31 January 2027. Accepted, with the money locked and nothing counted yet. Also made with `npm run demo-orders`.

| Step | Tx |
| --- | --- |
| Buyer locks 5.00 USDC | [927417b3…](https://stellar.expert/explorer/testnet/tx/927417b341786c9a4684bbd7058e0887ccf0e45f26c70d7535986d1e01049ff5) |
| Supplier accepts | [2ddfd628…](https://stellar.expert/explorer/testnet/tx/2ddfd628fcea18593ec9c719bad6bf5e56a7447eb20cbc526df308cc0a4786ef) |

## Payouts sent on to other chains

The demo supplier sent its own USDC on from Stellar over Circle's CCTP. Each delivery was made by Circle's Forwarding Service, and the amounts match what was quoted before signing.

| Sent from | Left Stellar | Arrived | Transactions |
| --- | --- | --- | --- |
| The app | 1.00 USDC | 0.949902 on Ethereum Sepolia | [Stellar](https://stellar.expert/explorer/testnet/tx/f543149cdb80f3dd2a1e594208ac685e272a609de2b879ba114c9edfcf18b66f) · [Ethereum](https://sepolia.etherscan.io/tx/0x350edc21250cec9e8fab353d5903a235d7ddd5a23edd5295c1ffa48b67d5bb75) |
| The app | 1.00 USDC | 0.947709 on Avalanche Fuji | [Stellar](https://stellar.expert/explorer/testnet/tx/f1e558c2bf0a0a99cd3bebc1afab06ee8d99cfc135b44e2ee2348d50cb5fdf61) · [Avalanche](https://testnet.snowtrace.io/tx/0xc44f759f9e3f86a41a86ae632f57930b6149edd569c8e1fd00e6a5c04028222a) |
| The app | 1.00 USDC | 0.949329 on OP Sepolia | [Stellar](https://stellar.expert/explorer/testnet/tx/38673edf50a7e82dd8a4f44281a9496adee2f9c581d75a26c8e0910a3c9c7bfe) · [OP](https://sepolia-optimism.etherscan.io/tx/0x0b1ce5c95410994901c5bfe58ef63f70ffdfac9ef2209db475461e96f740d469) |
| The app | 1.00 USDC | 0.948755 on Polygon Amoy | [Stellar](https://stellar.expert/explorer/testnet/tx/a4e2811af4e40b2525e54edc17447956c07ea14956b0c7624758fd95cfe4163d) · [Polygon](https://amoy.polygonscan.com/tx/0x53e8967b60f2c3c6e33df3df646e3d6059ac6a572747870d5f3327e1bd8469e8) |
| The app | 1.00 USDC | 0.923191 on Arbitrum Sepolia | [Stellar](https://stellar.expert/explorer/testnet/tx/683f89237b44475036965207c36c5dae02f1b8662d064e817af695552f5b4c6e) · [Arbitrum](https://sepolia.arbiscan.io/tx/0xff9c1b94dded49c4d53056fe643ef3515e559408131598f031555ca7ec3bf01d) |
| The app | 1.00 USDC | 0.94756 on Base Sepolia | [Stellar](https://stellar.expert/explorer/testnet/tx/973dfbece5ecf00a58cac9620f2dc29d7abb38db98abfc4ae2f4406f6b0e2650) · [Base](https://sepolia.basescan.org/tx/0x2a74c3d582c49017d1a7edac49d8c8d2ff8d1c8e7ba06abd5d9e17194ed02638) |
| The app | 1.00 USDC | 0.947553 on Base Sepolia | [Stellar](https://stellar.expert/explorer/testnet/tx/4a8a25e659a1018ee74c855f7f272fd6c43f55a04316c0c5f7ff8308aac4cc11) · [Base](https://sepolia.basescan.org/tx/0x61ed78218abf449f90f9865240ad5fe3921beca87f97ca2cbb979c2def662518) |
| `npm run send-out` | 1.00 USDC | 0.947573 on Base Sepolia | [Stellar](https://stellar.expert/explorer/testnet/tx/d2d47efbbcbebe1604ed6df88223fa870403e6ae50998cdca7003f655f438604) · [Base](https://sepolia.basescan.org/tx/0x86ffa733e79a3c347999ec99db31811664a87e650c84a805456044eec61dfe59) |

## Earlier escrows

Each redeploy is a new escrow from new code; the earlier ones stay on testnet, untouched.

- **Second escrow** [`CDOBS3GS243EKBNTCL5WCQVKPANNDDBRUCO36GYONDO5WCWRST6OF7LX`](https://stellar.expert/explorer/testnet/contract/CDOBS3GS243EKBNTCL5WCQVKPANNDDBRUCO36GYONDO5WCWRST6OF7LX) (wasm `fdd75039a82635c783b68c7b7b721a292b356c9650825934eebd1e8a0cb0ef70`): added order titles. The current escrow keeps its rules and adds one: **the referee rules on evidence**. It can step in once both counts are unsealed and disagree, or once the agreed date has passed with a count still sealed (`CountsStillSealed` #44 otherwise). Deploy: upload [faa07c05…](https://stellar.expert/explorer/testnet/tx/faa07c054b8c0dd88a7c876c568859e68c6703b86b2e995f7e3cc82141dc48d1) · deploy [a9a28c0a…](https://stellar.expert/explorer/testnet/tx/a9a28c0a326e1b170d86f8df0076b12df6ceb35b41b5ea2a57760355a12c0dae) · setup [e9b96ef7…](https://stellar.expert/explorer/testnet/tx/e9b96ef708aad8ad02dedee3489ed9a8d738232f57221a5b79f10fbe5655b9dd).

### The first escrow

Orders #1 to #3 ran on the first deployment, [`CBKOM7P5P2GSMTI22E3LUM2FPAZ7L3EQLWEQ43S7RGY7NT2Y4E7IYYDV`](https://stellar.expert/explorer/testnet/contract/CBKOM7P5P2GSMTI22E3LUM2FPAZ7L3EQLWEQ43S7RGY7NT2Y4E7IYYDV) (wasm `cb928b8d3ca1b8422a18a69a681c5f8aed5a7cc3cdddd3cfa3276daa983faf1d`). The second escrow kept the same payment rules and added one thing: every order carries a title of 1 to 64 bytes, so everyone named on it knows what it is for. The payment checks never read the title. The transactions below are on the first escrow.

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

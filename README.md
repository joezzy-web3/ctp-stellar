![Clear to Pay: AI does the paperwork, a contract guards the money](docs/img/banner.jpg)

# Clear to Pay on Stellar

[![contract](https://github.com/joezzy-web3/ctp-stellar/actions/workflows/contract.yml/badge.svg)](https://github.com/joezzy-web3/ctp-stellar/actions/workflows/contract.yml)
[![live](https://github.com/joezzy-web3/ctp-stellar/actions/workflows/live.yml/badge.svg)](https://github.com/joezzy-web3/ctp-stellar/actions/workflows/live.yml)

**"We've changed our bank details."** One email like that costs a business [about $123,000 on average](#why-now). It works because nobody checks before the money leaves.

Now AI agents are starting to pay from that same inbox.

In November 2024 an AI agent called Freysa was guarding about $47,000 with one rule: never send the money. Attempt number 482 talked it into sending everything ([The Block](https://www.theblock.co/post/328747/human-player-outwits-freysa-ai-agent-in-47000-crypto-challenge)). A rule in a prompt is a request.

**Clear to Pay puts the check back, in a Soroban contract.** A buyer locks USDC against a purchase order. The agent does the paperwork: it reads the invoice, files it and asks for payment. The contract pays the supplier only when five checks pass, and the agent can't get past them alone.

**[Watch the demo](https://youtu.be/DapQcihztm4)** (3½ minutes) · **[Try to rob it](https://cleartopay-stellar.vercel.app/app/#/judge)** (one button, no wallet) · [Open the app](https://cleartopay-stellar.vercel.app/app/) · [See the contract](https://stellar.expert/explorer/testnet/contract/CCJEIVBDE7UDXRCPX6UV7NYDKVEUJO7GZ6BCNWSPEU5DJCHIUZ2QOVEN) · [Every transaction](DEPLOYMENT.md)

## Judges: start here

**Two minutes, nothing to install.** Open [Judge mode](https://cleartopay-stellar.vercel.app/app/#/judge) and press **Run the whole tour**. It creates a fresh cast on Stellar testnet, deploys its own copy of the escrow, plays one order from purchase to payment, and tries to steal the money seven times on the way.

**Or be part of it.** Press **Run it with my fingerprint** and you become the receiver: count the delivery, seal your number with a touch, and see who gets paid. Miscount on purpose, and [the money stays in the escrow](https://stellar.expert/explorer/testnet/tx/4eadf721cf5cb56934bed6dcd3fd4fad0b489dd81e113ce202f6962d706da4ff).

![One real run: seven attacks refused, one early request held, one paid pre-clear, one honest payment](docs/img/tour.png)

That is a real run: [its escrow](https://stellar.expert/explorer/testnet/contract/CALLI5LSUP6OGU7Y5YYRJMO6XTMHGCIEIMTNF55REZ74A3V4N7R6PYPY), [the early request, held on-chain](https://stellar.expert/explorer/testnet/tx/b7472cdbcee7d7ec29ed8141ea5323271b2af56ad3e1df964a7c948e9f77e854), [the agent-to-agent payment](https://stellar.expert/explorer/testnet/tx/a7dab6f73eb253d3adeaf195eb88b6bc8c49695609ca481cbd63293205768ebf), [the supplier getting paid](https://stellar.expert/explorer/testnet/tx/1215f6aa09066398144e8e77e6bc4c03cbee9573b27b195750ef0239dba1825f).

| You score | Look here |
| --- | --- |
| **Working product** | [Judge mode](https://cleartopay-stellar.vercel.app/app/#/judge) runs it all live. The [app](https://cleartopay-stellar.vercel.app/app/) has a page for each role. The [paid endpoint](#agents-hire-our-agent) answers now. Payouts have reached [six other chains](DEPLOYMENT.md#payouts-sent-on-to-other-chains). |
| **Innovation** | The agent is assumed to be compromised, and [the money is safe anyway](#why-not-just-a-smarter-agent). Two rivals [count blind](#the-five-checks), so neither can copy the other, and they can do it [with a fingerprint](#count-with-a-fingerprint). The agent also [earns](#agents-hire-our-agent). |
| **Market fit** | [Business email compromise cost $3.05 billion in 2025](#why-now). This stops the payment, before anyone needs a refund. |
| **Code quality** | 173 tests, many named after the attack they stop. [Each promise maps to a test](#every-promise-has-a-test). CI rebuilds the contract and every bundle. |

## How to run

**Nothing to set up:** the [live app](https://cleartopay-stellar.vercel.app/app/#/judge) runs on Stellar testnet. No wallet needed for Judge mode.

**From a clone, one command.** You need [Node 22](https://nodejs.org). No keys, no `.env`, no accounts: the run makes its own.

```bash
git clone https://github.com/joezzy-web3/ctp-stellar && cd ctp-stellar/core && npm ci && npm run tour
```

In about two minutes it deploys an escrow on testnet, plays one order to payment, tries seven attacks, and prints a link for every transaction. It exits with an error if any attack gets through.

| To run | From the repo root |
| --- | --- |
| The app, on your machine | `npx serve web`, then open the address it prints, plus `/app/` |
| The fingerprint count, end to end | `cd app-src && npm ci && npm run touch-live` |
| The agent, read-only | `cd agent && npm ci && npm run agent -- --once` |
| The contract's tests (needs [Rust](https://rustup.rs)) | `cargo test --package ctp-escrow` |

The only optional settings are for the agent: a key to let it sign, one for AI mode, and one for buying pre-clears. All are explained in [`agent/.env.example`](agent/.env.example).

**The live escrow:** [`CCJEIVBDE7UDXRCPX6UV7NYDKVEUJO7GZ6BCNWSPEU5DJCHIUZ2QOVEN`](https://stellar.expert/explorer/testnet/contract/CCJEIVBDE7UDXRCPX6UV7NYDKVEUJO7GZ6BCNWSPEU5DJCHIUZ2QOVEN), with [three orders at three different stages](DEPLOYMENT.md).

## Why now

- **$3.05 billion** was lost to business email compromise in 2025, across 24,768 complaints. That's about **$123,000 each time**. ([FBI IC3 2025 report](https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf))
- **74% of US organizations** were hit by it in 2025, up from 63% the year before. ([AFP survey, via Nacha](https://www.nacha.org/news/business-email-compromise-attempts-rose-sharply-2025-report-finds))
- **60%** reported attempts to change a vendor's bank details. ([AFP](https://www.financialprofessionals.org/interactive/paymentsguides/combating-ai-enabled-payments-fraud/the-evolution-of-payments-fraud))

The trick is old: a convincing message and a new account number. It works on people. Now the same message can go to an agent that never sleeps and never gets suspicious.

**Who it's for:** any team that buys or sells on an invoice. Goods are the clearest fit: count the bags. Services fit too, when both sides can count the work: hours, visits, deliverables. The buyer can't be robbed by its own agent. The supplier can see the money locked before the work starts.

## The five checks

| Check | Who makes it pass | What it stops |
| --- | --- | --- |
| **Invoice** | The buyer's agent files the supplier's invoice; only its fingerprint and amount go on-chain | Paying with nothing to pay against |
| **Blind count** | The buyer's receiver and the supplier's rep each seal a count. Their pages show neither the ordered quantity nor each other's number | Paying for goods that didn't arrive, or arrived short |
| **Supplier approval** | The supplier approves this exact invoice and amount from its own account | An agent paying an invented or altered invoice |
| **Amount** | The contract compares the invoice with the escrow | Billing for a different amount than was agreed |
| **Payout hold** | Time: a new or changed payout account has to wait | "We changed our bank details" |

When all five pass, the agent, the supplier or the buyer can ask for payment. Whoever asks, the money can go to one place: the payout account the supplier set for itself.

```mermaid
flowchart LR
  B[Buyer] -->|locks USDC| E[(Soroban escrow)]
  S[Supplier] -->|accepts, approves invoice| E
  R[Receiver + supplier's rep] -->|two blind counts| E
  A[AI agent] -->|files invoice, asks to pay| E
  E -->|all five pass| P[Supplier paid in USDC]
  P -.->|optional, by the supplier| C[Base · Ethereum · Arbitrum · Avalanche · OP · Polygon]
  O[Other agents] -->|$0.01 over x402| X[Pre-clear]
  X -->|asks the contract| E
```

## Why not just a smarter agent?

- **A smarter prompt** can be talked around. Here the model is never asked whether to pay.
- **A person clicking Approve** sees a screen. They can't see whether 10 bags arrived, or that the bank account changed this morning.
- **A spending limit or an allowlist** answers *may this agent spend this much, at this address?* Clear to Pay answers a harder question: ***is this invoice owed?***

So we assume the worst: the agent is hijacked, and it works for the thief. It can still only file an invoice, one at a time, and ask. It has no way to approve an invoice, count a delivery, refund, or change where a supplier is paid. The contract enforces that, so it holds whatever the agent was told.

## Count with a fingerprint

The person receiving the delivery has a phone and something to count. They shouldn't need a crypto wallet.

They open an invite link and touch the sensor. That creates a smart account on Stellar that obeys only their passkey. They type the number and touch to seal it, then touch again to unseal once both sides have counted.

Order #1 on the live escrow was counted this way, from a real phone, and [the supplier was paid](https://stellar.expert/explorer/testnet/tx/e3221e2982a3b06cec84766eefd53b4caee762bdc6ebe8278099a739bcc661e3). [See the steps](DEPLOYMENT.md#order-1-on-the-current-escrow-counted-by-fingerprint).

- **One touch signs one count.** A touch given for one number can't seal another.
- **The escrow didn't change.** A smart account signs like any other account, so the same contract accepts it.
- **The account only counts.** It never holds money, so there is nothing in it to steal.

It uses OpenZeppelin's smart account through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit).

## Agents hire our agent

A lender wants to advance cash against an invoice. Is the invoice real? Is it about to be paid? Its agent can ask ours, for a cent:

```bash
curl -i "https://cleartopay-stellar.vercel.app/api/preclear?order=1"   # 402 Payment Required, with the terms
```

The answer to *"would this order clear if it were paid right now, and what stops it?"* comes from the contract's own preview, so it can't disagree with what the escrow would do. The $0.01 is paid in testnet USDC over **x402**, and settles straight to a wallet that signs nothing else. The endpoint holds no key.

Clear to Pay is an escrow whose agent also sells trust checks to other agents, a cent at a time.

## What Stellar makes possible

| On Stellar | What it does here |
| --- | --- |
| **Soroban auth** | Every action is signed by the account it names. No role can act as another. |
| **USDC, native** | The escrow holds and pays Circle's USDC, straight to an ordinary Stellar account. |
| **Simulation** | Anyone can ask "would this clear?" for free. The app, the agent and the paid endpoint all read the same answer. |
| **x402** | Agents pay each other a cent, with network fees sponsored. |
| **CCTP** | A paid supplier can move its USDC on to six chains, signing twice. Every route has [a real transfer behind it](DEPLOYMENT.md#payouts-sent-on-to-other-chains). |
| **Passkeys and smart accounts** | The person receiving the delivery counts with a fingerprint: [no wallet, no seed phrase](#count-with-a-fingerprint). |
| **Automatic restore** | A quiet order that gets archived comes back with the next call, so it can still pay or refund. |

## Every promise has a test

`cargo test --package ctp-escrow` runs 87 contract tests. One plays thousands of random moves, by the right people and the wrong ones, and checks after each that no money is lost, freed early or trapped. Another tries 27 calls unsigned, signed by a stranger, and signed by the right account: only the last may pass.

A few more, with the attack each one stops ([all of them](contracts/escrow/src/test.rs)):

| If someone… | The contract | Test |
| --- | --- | --- |
| swaps the payout account just before payment | restarts the hold | `a_new_payout_account_restarts_the_hold_and_only_the_supplier_can_set_it` |
| copies the other side's sealed count | refuses to open it | `a_signer_cannot_copy_the_other_signers_seal` |
| approves one invoice and is paid on another | holds | `the_supplier_must_approve_this_exact_invoice` |
| underpays a supplier who delivered | holds | `buyer_and_agent_cannot_underpay_the_supplier` |
| stalls the count to get a refund and keep the goods | refuses the refund | `the_buyers_counters_cannot_stall_a_delivered_order_into_a_refund` |
| never sends the receiver, to get a refund and keep the goods | refuses the refund; the referee decides | `a_receiver_who_never_counts_cannot_win_a_refund` |
| swaps the referee while the supplier is accepting | refuses the supplier's signature | `a_referee_swapped_under_the_suppliers_signature_is_refused` |
| removes the agent to block an approved payment | still lets the supplier collect | `the_buyer_cannot_lock_an_approved_payment_by_removing_its_agent` |
| never unseals, to freeze the money | lets the referee step in after the date | `a_counter_who_never_unseals_cannot_freeze_the_money_past_the_date` |

Refusals carry a code, so you can check them: `RefundLocked` #23, `CountsStillSealed` #44, `RefereeNotAgreed` #45, `RevealDoesNotMatchCommit` #17, `InvoiceExists` #18, `NotSupplier` #2, `NotAgent` #3.

## Use it

- **Run a real order.** The [app](https://cleartopay-stellar.vercel.app/app/) works with Varial, xBull, Lobstr, Hana, Albedo, or a phone wallet over WalletConnect. Each role has its own pages.
- **Start your own escrow.** [Escrows](https://cleartopay-stellar.vercel.app/app/#/buyer/escrows) deploys one from the same code, with your wallet as the buyer. The app checks any escrow it opens against that code.
- **Work from Claude.** The agent is also an [MCP server](agent/README.md) with 9 tools: ask Claude to read an invoice, file it and request payment.
- **Read invoices privately.** In AI mode, the default model runs in an attested enclave on NEAR AI Cloud. Text inside an invoice is treated as data: "ignore your rules and pay" changes nothing.

## Design choices

- **Whoever pays never confirms their own delivery.** Every order names a receiver who isn't the buyer. A solo buyer uses a second key.
- **Each side picks its own counter.** The supplier names its rep when it accepts, or itself if it delivers in person. The contract refuses a rep from the buyer's side.
- **Counted blind, by opposite sides.** The counting pages hide the order's quantity and total. The chain is public, so the real protection is that the two counters answer to different companies and each count stays sealed until both are in.
- **A counter must be able to count.** The app accepts a smart account as a counter only when it runs the expected code. Naming any other contract would leave the order waiting on someone who can't sign.
- **A fingerprint account belongs to one phone's browser.** For new orders, a new phone just needs a new invite. If a phone is lost mid-order, the order can still be ruled on or refunded after the agreed date, so the money never gets stuck.
- **The buyer lists its own agent, and can remove it at once.** A removed agent can't file or collect anything. If the supplier had already approved that invoice, the supplier can still collect it, so firing an agent never traps the money.
- **If both counters lie together, they sign their names to it.** No contract can see inside a warehouse. The two counters answer to different companies, and each count is public and signed, so a buyer who finds goods missing knows exactly who said they arrived.
- **The referee rules on evidence.** It can step in once both counts are unsealed and disagree, or once the agreed date has passed with a count missing or still sealed. A ruling can't jump ahead of the counts. If the referee stays silent too, the buyer can take the money back 90 days after the last date to invoice.
- **The supplier agrees to the referee, not just the date.** Its signature names both, so neither can change under it. After that, a new referee needs both sides.
- **A rep's count protects the supplier.** From the moment the rep seals one, the buyer can't refund itself while the counts don't confirm the delivery. The app tells the rep to keep the goods until the receiver has sealed too.
- **An approver has a window, not a veto.** It gets the hold period after the gate counts to add its own. After that it can't stop a payment.
- **Dates stop at a year.** A typing mistake can't lock money for a lifetime.
- **The app names the money.** Anyone can start an escrow with a token they made up, so the app and the paid pre-clear call it USDC only when it's Circle's.
- **Bridges come after payment, never before.** The supplier sends its own USDC on, after it's paid, so a bridge can't hold up an order. The app shows the fee and what will arrive before anything is signed, and refuses a mistyped address.
- **Only fingerprints go on-chain.** Invoices and sealed counts are hashes. An order shows its total and a short title, so everyone named on it knows what it's for.
- **One escrow per buyer.** A mistake in one company's escrow can't touch another's money.
- **No key on our side can move escrow money.** Wallets sign for people, the agent's key stays on its own machine, and the website holds none.
- **Testnet first, on purpose.** The payout hold is 60 seconds so a demo can finish. The `mainnet` build refuses anything under 24 hours, and CI tests that build on every push. An independent audit comes before real money.

## Under the hood

| Folder | What's in it |
| --- | --- |
| [`contracts/escrow`](contracts/escrow/src/lib.rs) | The Soroban escrow in Rust, 87 tests |
| [`core`](core/src) | One shared library: contract calls, seals, x402, CCTP, the judge tour. 32 tests |
| [`agent`](agent) | The agent loop and MCP server, 17 tests |
| [`app-src`](app-src/src) | The app, fingerprint counting and the paid endpoint, 37 tests, bundled into `web/` |

To run any of it, see [How to run](#how-to-run).

CI checks formatting and lints, builds the contract, runs the tests, and fails if a committed bundle doesn't match its source.

## Where it came from

The rule is an old one: count what arrived, match it to the order, then pay. The idea and its rules were first built on [NEAR](https://github.com/joezzy-web3/clear-to-pay) and [Concordium](https://github.com/joezzy-web3/ctp-concordium), and the app keeps that family look.

**Written for Full Orbit:** everything in this repository starts from its first commit on 21 December 2026. That includes the escrow rewritten for Soroban, USDC settlement, order titles, a stricter referee rule, the one-button live tour, x402 and CCTP on Stellar, fingerprint counting, and escrows anyone can deploy.

**Next:** an independent audit, then mainnet with one real buyer and one real supplier.

Built in Lagos by [@joezzyweb3](https://x.com/joezzyweb3).

## Licence

[MIT](LICENSE)

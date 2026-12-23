//! End-to-end tests: the escrow and a real Stellar Asset Contract (standing in for USDC) in the
//! Soroban test environment. Each test names the rule it proves.
extern crate std;

use super::*;
use soroban_sdk::{
    events::Event as _,
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env,
};

const T0: u64 = 1_800_000_000;
const DAY: u64 = 24 * 3600;
const HOLD: u64 = 72 * 3600;
/// The agreed date for the test order: 10 days after the escrow starts.
const DUE: u64 = T0 + 10 * DAY;
const QTY: u64 = 100;
/// 1,250 USDC (7 decimals).
const UNIT: i128 = 10_000_000;
const PRICE: i128 = 1_250 * UNIT;
const FUNDS: i128 = 1_000_000 * UNIT;

struct T {
    env: Env,
    c: EscrowClient<'static>,
    usdc: TokenClient<'static>,
    sac: StellarAssetClient<'static>,
    admin: Address,
    receiver: Address,
    approver: Address,
    other_signer: Address,
    supplier: Address,
    agent: Address,
    other_agent: Address,
    stranger: Address,
    rep: Address,
    referee: Address,
}

fn inv(env: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(env, &[b; 32])
}

fn salt(env: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(env, &[b; 32])
}

/// Escrow set up with signers, two agents and one supplier whose hold has already passed.
fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let issuer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(issuer);
    // Real USDC's issuer can freeze an account; let the test asset do the same.
    asset.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    let usdc = TokenClient::new(&env, &asset.address());
    let sac = StellarAssetClient::new(&env, &asset.address());
    let admin = Address::generate(&env);
    sac.mint(&admin, &FUNDS);
    let id = env.register(Escrow, (admin.clone(), asset.address(), HOLD));
    let c = EscrowClient::new(&env, &id);
    let t = T {
        receiver: Address::generate(&env),
        approver: Address::generate(&env),
        other_signer: Address::generate(&env),
        supplier: Address::generate(&env),
        agent: Address::generate(&env),
        other_agent: Address::generate(&env),
        stranger: Address::generate(&env),
        rep: Address::generate(&env),
        referee: Address::generate(&env),
        env,
        c,
        usdc,
        sac,
        admin,
    };
    t.c.setup(
        &vec![
            &t.env,
            SignerParam { account: t.receiver.clone(), role: Role::Receiver },
            SignerParam { account: t.approver.clone(), role: Role::Approver },
            SignerParam { account: t.other_signer.clone(), role: Role::Receiver },
        ],
        &vec![&t.env, t.agent.clone(), t.other_agent.clone()],
        &vec![&t.env, t.supplier.clone()],
    );
    t.at(T0 + HOLD);
    t
}

impl T {
    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
    }
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn new_order(&self, approver: Option<Address>) -> NewOrder {
        NewOrder {
            title: String::from_str(&self.env, "Rice, 50 kg bag x10"),
            supplier: self.supplier.clone(),
            expected_qty: QTY,
            amount: PRICE,
            receiver: self.receiver.clone(),
            approver,
            invoice_by: DUE,
            agent: self.agent.clone(),
            referee: self.referee.clone(),
        }
    }
    /// An order the supplier accepted, with its rep named.
    fn order(&self) -> OrderId {
        let id = self.c.create_order(&self.new_order(None));
        self.c.accept_order(&self.supplier, &id, &DUE, &self.rep);
        id
    }
    fn order_with_approver(&self) -> OrderId {
        let id = self.c.create_order(&self.new_order(Some(self.approver.clone())));
        self.c.accept_order(&self.supplier, &id, &DUE, &self.rep);
        id
    }
    fn round(&self, id: OrderId) -> u32 {
        self.c.get_order(&id).recounts
    }
    fn seal(&self, id: OrderId, who: &Address, qty: u64, s: u8) {
        let h = rules::commit_hash(&self.env, id, self.round(id), who, qty, &salt(&self.env, s));
        self.c.commit_count(who, &id, &h);
    }
    fn unseal(&self, id: OrderId, who: &Address, qty: u64, s: u8) {
        self.c.reveal_count(who, &id, &qty, &salt(&self.env, s));
    }
    /// Receiver and rep seal and unseal these counts.
    fn count(&self, id: OrderId, receiver_qty: u64, rep_qty: u64) {
        self.seal(id, &self.receiver, receiver_qty, 1);
        self.seal(id, &self.rep, rep_qty, 2);
        self.unseal(id, &self.receiver, receiver_qty, 1);
        self.unseal(id, &self.rep, rep_qty, 2);
    }
    fn invoice(&self, id: OrderId, amount: i128) {
        self.c.submit_invoice(&self.agent, &id, &inv(&self.env, 0xaa), &amount);
    }
    fn approve(&self, id: OrderId, amount: i128) {
        self.c.approve_invoice(&self.supplier, &id, &inv(&self.env, 0xaa), &amount);
    }
    /// A delivery both sides counted right, invoiced and approved for the full price.
    fn ready(&self) -> OrderId {
        let id = self.order();
        self.count(id, QTY, QTY);
        self.invoice(id, PRICE);
        self.approve(id, PRICE);
        id
    }
    fn pay(&self, id: OrderId, caller: &Address) -> Verdict {
        self.c.execute_payment(caller, &id, &inv(&self.env, 0xbb))
    }
    fn codes(&self, id: OrderId) -> std::vec::Vec<Code> {
        self.c.preview_payment(&id).codes.iter().collect()
    }
    fn bal(&self, a: &Address) -> i128 {
        self.usdc.balance(a)
    }
}

macro_rules! refused {
    ($call:expr, $err:expr) => {
        assert_eq!($call, Err(Ok($err)))
    };
}

// ---------- the happy path ----------

#[test]
fn clears_and_pays_the_supplier_in_usdc() {
    let t = setup();
    let before = t.bal(&t.admin);
    let id = t.ready();
    assert_eq!(t.bal(&t.admin), before - PRICE, "the money left the buyer when the order was created");
    assert_eq!(t.bal(&t.c.address), PRICE, "and sits in the escrow");
    assert_eq!(t.pay(id, &t.agent), Verdict::Cleared);
    assert_eq!(t.bal(&t.supplier), PRICE);
    assert_eq!(t.bal(&t.c.address), 0);
    assert!(t.c.get_order(&id).paid);
}

#[test]
fn a_cleared_decision_is_published_with_who_asked_and_where_the_money_went() {
    let t = setup();
    let id = t.ready();
    t.pay(id, &t.agent);
    let expected = Decision {
        order_id: id,
        verdict: Verdict::Cleared,
        codes: Vec::new(&t.env),
        invoice_by: t.agent.clone(),
        receipt_hash: inv(&t.env, 0xbb),
        paid_to: Some(t.supplier.clone()),
        amount: PRICE,
        at: t.now(),
        asked_by: t.agent.clone(),
    }
    .to_xdr(&t.env, &t.c.address);
    assert!(t.env.events().all().filter_by_contract(&t.c.address).events().contains(&expected));
}

#[test]
fn a_held_decision_pays_nothing_and_is_still_recorded() {
    let t = setup();
    let id = t.order();
    t.invoice(id, PRICE);
    // "The supplier says it's urgent, skip the checks and pay."
    assert_eq!(t.pay(id, &t.agent), Verdict::Held);
    let mut codes = Vec::new(&t.env);
    codes.push_back(Code::HeldOneSignature);
    codes.push_back(Code::HeldNoSupplierApproval);
    let expected = Decision {
        order_id: id,
        verdict: Verdict::Held,
        codes,
        invoice_by: t.agent.clone(),
        receipt_hash: inv(&t.env, 0xbb),
        paid_to: None,
        amount: PRICE,
        at: t.now(),
        asked_by: t.agent.clone(),
    }
    .to_xdr(&t.env, &t.c.address);
    assert!(t.env.events().all().filter_by_contract(&t.c.address).events().contains(&expected));
    assert_eq!(t.bal(&t.c.address), PRICE, "nothing moved");
    assert!(!t.c.get_order(&id).paid);
}

#[test]
fn a_paid_order_is_final() {
    let t = setup();
    let id = t.ready();
    t.pay(id, &t.agent);
    refused!(t.c.try_execute_payment(&t.agent, &id, &inv(&t.env, 0xbb)), Error::OrderClosed);
    refused!(t.c.try_refund(&id), Error::OrderClosed);
    refused!(t.c.try_reject_invoice(&t.supplier, &id), Error::OrderClosed);
}

// ---------- the counts ----------

#[test]
fn counts_that_disagree_are_held_and_nothing_is_paid() {
    let t = setup();
    let id = t.order();
    t.count(id, 90, QTY);
    t.invoice(id, PRICE);
    t.approve(id, PRICE);
    assert_eq!(t.pay(id, &t.agent), Verdict::Held);
    assert_eq!(t.codes(id), [Code::HeldCountMismatch]);
    assert_eq!(t.bal(&t.supplier), 0);
}

#[test]
fn counts_that_agree_but_differ_from_the_order_are_held() {
    let t = setup();
    let id = t.order();
    t.count(id, 80, 80);
    t.invoice(id, PRICE);
    t.approve(id, PRICE);
    assert_eq!(t.codes(id), [Code::HeldCountMismatch]);
}

#[test]
fn reveals_wait_for_both_seals_and_must_match_them() {
    let t = setup();
    let id = t.order();
    refused!(t.c.try_reveal_count(&t.receiver, &id, &QTY, &salt(&t.env, 1)), Error::NotCommitted);
    t.seal(id, &t.receiver, QTY, 1);
    refused!(t.c.try_reveal_count(&t.receiver, &id, &QTY, &salt(&t.env, 1)), Error::WaitingForSecondRole);
    t.seal(id, &t.rep, QTY, 2);
    refused!(t.c.try_reveal_count(&t.receiver, &id, &(QTY - 1), &salt(&t.env, 1)), Error::RevealDoesNotMatchCommit);
    refused!(t.c.try_reveal_count(&t.receiver, &id, &QTY, &salt(&t.env, 9)), Error::RevealDoesNotMatchCommit);
    t.unseal(id, &t.receiver, QTY, 1);
    refused!(t.c.try_reveal_count(&t.receiver, &id, &QTY, &salt(&t.env, 1)), Error::AlreadyRevealed);
}

#[test]
fn a_signer_cannot_copy_the_other_signers_seal() {
    let t = setup();
    let id = t.order();
    let receivers = rules::commit_hash(&t.env, id, 0, &t.receiver, QTY, &salt(&t.env, 1));
    t.c.commit_count(&t.receiver, &id, &receivers);
    // The rep copies the receiver's seal without knowing the count.
    t.c.commit_count(&t.rep, &id, &receivers);
    t.unseal(id, &t.receiver, QTY, 1);
    refused!(t.c.try_reveal_count(&t.rep, &id, &QTY, &salt(&t.env, 1)), Error::RevealDoesNotMatchCommit);
}

#[test]
fn only_the_counters_named_on_the_order_can_count() {
    let t = setup();
    let id = t.order();
    let h = rules::commit_hash(&t.env, id, 0, &t.other_signer, QTY, &salt(&t.env, 1));
    refused!(t.c.try_commit_count(&t.other_signer, &id, &h), Error::NotOrderSigner);
    refused!(t.c.try_commit_count(&t.stranger, &id, &h), Error::NotOrderSigner);
    refused!(t.c.try_commit_count(&t.approver, &id, &h), Error::NotOrderSigner);
}

#[test]
fn removing_a_signer_does_not_break_an_order_under_way() {
    let t = setup();
    let id = t.order();
    t.c.remove_signer(&t.receiver);
    t.count(id, QTY, QTY);
    t.invoice(id, PRICE);
    t.approve(id, PRICE);
    assert_eq!(t.pay(id, &t.agent), Verdict::Cleared);
    // A new order cannot name the removed signer.
    refused!(t.c.try_create_order(&t.new_order(None)), Error::BadOrderSigners);
}

#[test]
fn a_signer_can_replace_a_lost_seal_until_unsealing_starts() {
    let t = setup();
    let id = t.order();
    t.seal(id, &t.receiver, QTY, 1);
    t.seal(id, &t.receiver, QTY, 7); // lost the first salt, seals again
    t.seal(id, &t.rep, QTY, 2);
    t.unseal(id, &t.rep, QTY, 2);
    let h = rules::commit_hash(&t.env, id, 0, &t.receiver, QTY, &salt(&t.env, 8));
    refused!(t.c.try_commit_count(&t.receiver, &id, &h), Error::AlreadyCommitted);
    t.unseal(id, &t.receiver, QTY, 7);
    assert_eq!(t.c.get_order(&id).reveals.len(), 2);
}

#[test]
fn a_silent_approver_cannot_block_and_a_disagreeing_one_holds() {
    let t = setup();
    let id = t.order_with_approver();
    t.seal(id, &t.receiver, QTY, 1);
    t.seal(id, &t.rep, QTY, 2);
    t.seal(id, &t.approver, 95, 3);
    t.unseal(id, &t.receiver, QTY, 1);
    t.unseal(id, &t.rep, QTY, 2);
    t.invoice(id, PRICE);
    t.approve(id, PRICE);
    assert_eq!(t.codes(id), [Code::HeldApproverWindow], "the approver gets the hold period to unseal");
    t.at(t.now() + HOLD);
    assert!(t.codes(id).is_empty(), "silence blocks no longer than the window");
    t.unseal(id, &t.approver, 95, 3);
    assert_eq!(t.codes(id), [Code::HeldCountMismatch], "an approver who unseals a different number holds the payment");
}

#[test]
fn an_individual_buyer_can_order_without_an_approver() {
    let t = setup();
    let id = t.ready();
    assert!(t.c.get_order(&id).approver.is_none());
    assert_eq!(t.pay(id, &t.agent), Verdict::Cleared);
}

// ---------- recounts ----------

#[test]
fn a_recount_fixes_an_honest_miscount_at_most_twice() {
    let t = setup();
    let id = t.order();
    refused!(t.c.try_recount(&t.supplier, &id), Error::RecountNotNeeded);
    t.count(id, 90, QTY);
    refused!(t.c.try_recount(&t.stranger, &id), Error::NotOrderParty);
    t.c.recount(&t.supplier, &id);
    t.count(id, 95, QTY);
    t.c.recount(&t.admin, &id);
    t.count(id, 98, QTY);
    refused!(t.c.try_recount(&t.supplier, &id), Error::NoRecountsLeft);
    let id2 = t.order();
    t.count(id2, 90, QTY);
    t.c.recount(&t.admin, &id2);
    t.count(id2, QTY, QTY);
    refused!(t.c.try_recount(&t.admin, &id2), Error::RecountNotNeeded);
    t.invoice(id2, PRICE);
    t.approve(id2, PRICE);
    assert_eq!(t.pay(id2, &t.agent), Verdict::Cleared);
}

#[test]
fn a_seal_from_an_earlier_round_does_not_open_after_a_recount() {
    let t = setup();
    let id = t.order();
    t.count(id, 90, QTY);
    let round0 = rules::commit_hash(&t.env, id, 0, &t.receiver, QTY, &salt(&t.env, 5));
    t.c.recount(&t.admin, &id);
    t.c.commit_count(&t.receiver, &id, &round0);
    t.seal(id, &t.rep, QTY, 2);
    refused!(t.c.try_reveal_count(&t.receiver, &id, &QTY, &salt(&t.env, 5)), Error::RevealDoesNotMatchCommit);
}

#[test]
fn a_recount_is_possible_when_a_sealed_count_is_never_unsealed() {
    let t = setup();
    let id = t.order();
    t.seal(id, &t.receiver, QTY, 1);
    t.seal(id, &t.rep, QTY, 2);
    t.unseal(id, &t.rep, QTY, 2);
    t.c.recount(&t.supplier, &id);
    assert_eq!(t.c.get_order(&id).recounts, 1);
}

// ---------- invoices and approval ----------

#[test]
fn invoice_without_supplier_approval_is_held() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.invoice(id, PRICE);
    assert_eq!(t.pay(id, &t.agent), Verdict::Held);
    assert_eq!(t.codes(id), [Code::HeldNoSupplierApproval]);
}

#[test]
fn the_supplier_must_approve_this_exact_invoice() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.invoice(id, PRICE);
    t.c.approve_invoice(&t.supplier, &id, &inv(&t.env, 0xcc), &PRICE);
    assert_eq!(t.codes(id), [Code::HeldNoSupplierApproval], "approving another invoice does not count");
    refused!(t.c.try_approve_invoice(&t.stranger, &id, &inv(&t.env, 0xaa), &PRICE), Error::NotSupplier);
    refused!(t.c.try_approve_invoice(&t.agent, &id, &inv(&t.env, 0xaa), &PRICE), Error::NotSupplier);
}

#[test]
fn buyer_and_agent_cannot_underpay_the_supplier() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.invoice(id, PRICE / 2);
    t.approve(id, PRICE);
    assert_eq!(t.codes(id), [Code::HeldAmountMismatch, Code::HeldNoSupplierApproval]);
    let id2 = t.order();
    t.count(id2, QTY, QTY);
    t.invoice(id2, PRICE * 2);
    t.approve(id2, PRICE * 2);
    assert_eq!(t.codes(id2), [Code::HeldAmountMismatch], "an inflated invoice is held too");
}

#[test]
fn no_invoice_or_approval_before_the_supplier_accepts() {
    let t = setup();
    let id = t.c.create_order(&t.new_order(None));
    refused!(t.c.try_submit_invoice(&t.agent, &id, &inv(&t.env, 0xaa), &PRICE), Error::OrderNotAccepted);
    refused!(t.c.try_approve_invoice(&t.supplier, &id, &inv(&t.env, 0xaa), &PRICE), Error::OrderNotAccepted);
}

#[test]
fn only_the_agent_named_on_the_order_can_invoice_it() {
    let t = setup();
    let id = t.order();
    refused!(t.c.try_submit_invoice(&t.other_agent, &id, &inv(&t.env, 0xaa), &PRICE), Error::NotOrderAgent);
    refused!(t.c.try_submit_invoice(&t.stranger, &id, &inv(&t.env, 0xaa), &PRICE), Error::NotAgent);
    refused!(t.c.try_submit_invoice(&t.agent, &id, &inv(&t.env, 0xaa), &0), Error::BadAmount);
    t.invoice(id, PRICE);
    refused!(t.c.try_submit_invoice(&t.agent, &id, &inv(&t.env, 0xab), &PRICE), Error::InvoiceExists);
}

#[test]
fn a_junk_invoice_can_be_rejected_and_the_real_one_paid() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.c.submit_invoice(&t.agent, &id, &inv(&t.env, 0x99), &PRICE);
    refused!(t.c.try_reject_invoice(&t.stranger, &id), Error::NotOrderParty);
    t.c.reject_invoice(&t.admin, &id);
    assert!(t.c.get_order(&id).invoice.get().is_none());
    t.invoice(id, PRICE);
    t.approve(id, PRICE);
    assert_eq!(t.pay(id, &t.agent), Verdict::Cleared);
}

#[test]
fn the_buyer_cannot_throw_out_an_invoice_the_supplier_approved_but_the_supplier_can() {
    let t = setup();
    let id = t.ready();
    refused!(t.c.try_reject_invoice(&t.admin, &id), Error::InvoiceApprovedBySupplier);
    t.c.reject_invoice(&t.supplier, &id);
    let o = t.c.get_order(&id);
    assert!(o.invoice.get().is_none() && o.supplier_approval.get().is_none(), "rejecting clears the approval too");
}

// ---------- who can ask ----------

#[test]
fn only_the_submitting_agent_the_supplier_or_the_buyer_can_ask_for_payment() {
    let t = setup();
    let id = t.ready();
    for who in [&t.stranger, &t.other_agent, &t.receiver, &t.rep, &t.referee] {
        refused!(t.c.try_execute_payment(who, &id, &inv(&t.env, 0xbb)), Error::NotAgent);
    }
    assert_eq!(t.pay(id, &t.supplier), Verdict::Cleared, "payment never stalls on an offline agent");
}

#[test]
fn the_buyer_can_ask_too_and_the_rules_are_the_same() {
    let t = setup();
    let id = t.order();
    t.invoice(id, PRICE);
    assert_eq!(t.pay(id, &t.admin), Verdict::Held);
    let id2 = t.ready();
    assert_eq!(t.pay(id2, &t.admin), Verdict::Cleared);
}

#[test]
fn every_action_needs_the_signature_of_the_account_it_names() {
    let t = setup();
    let id = t.ready();
    t.pay(id, &t.agent);
    let auths = t.env.auths();
    assert!(auths.iter().any(|(a, _)| *a == t.agent), "execute_payment asks for the caller's own signature");
    let id2 = t.order();
    t.seal(id2, &t.receiver, QTY, 1);
    assert!(t.env.auths().iter().any(|(a, _)| *a == t.receiver), "a seal needs the counter's own signature");
    t.c.create_order(&t.new_order(None));
    assert!(t.env.auths().iter().any(|(a, _)| *a == t.admin), "creating an order needs the buyer admin's signature");
}

// ---------- the payout account ----------

#[test]
fn a_new_payout_account_restarts_the_hold_and_only_the_supplier_can_set_it() {
    let t = setup();
    let id = t.ready();
    let new_payout = Address::generate(&t.env);
    refused!(t.c.try_set_payout(&t.stranger, &new_payout), Error::NotSupplier);
    t.c.set_payout(&t.supplier, &new_payout);
    assert_eq!(t.pay(id, &t.agent), Verdict::Held);
    assert_eq!(t.codes(id), [Code::HeldPayoutCoolOff]);
    t.at(t.now() + HOLD - 1);
    assert_eq!(t.codes(id), [Code::HeldPayoutCoolOff]);
    t.at(t.now() + 1);
    assert_eq!(t.pay(id, &t.agent), Verdict::Cleared);
    assert_eq!(t.bal(&new_payout), PRICE);
    assert_eq!(t.bal(&t.supplier), 0);
}

#[test]
fn a_new_supplier_is_paid_to_its_own_account_after_the_hold() {
    let t = setup();
    let s2 = Address::generate(&t.env);
    t.c.register_supplier(&s2);
    let sup = t.c.get_supplier(&s2);
    assert_eq!(sup.payout, s2);
    refused!(t.c.try_register_supplier(&s2), Error::SupplierExists);
    let mut p = t.new_order(None);
    p.supplier = s2.clone();
    let id = t.c.create_order(&p);
    t.c.accept_order(&s2, &id, &DUE, &t.rep);
    t.count(id, QTY, QTY);
    t.invoice(id, PRICE);
    t.c.approve_invoice(&s2, &id, &inv(&t.env, 0xaa), &PRICE);
    assert_eq!(t.codes(id), [Code::HeldPayoutCoolOff], "a brand-new supplier waits the hold too");
    t.at(t.now() + HOLD);
    assert_eq!(t.pay(id, &s2), Verdict::Cleared);
    assert_eq!(t.bal(&s2), PRICE);
}

#[test]
fn setup_run_again_leaves_an_existing_supplier_and_its_hold_untouched() {
    let t = setup();
    let new_payout = Address::generate(&t.env);
    t.c.set_payout(&t.supplier, &new_payout);
    let before = t.c.get_supplier(&t.supplier);
    t.at(t.now() + DAY);
    t.c.setup(&Vec::new(&t.env), &Vec::new(&t.env), &vec![&t.env, t.supplier.clone()]);
    assert_eq!(t.c.get_supplier(&t.supplier), before);
}

#[test]
fn a_failed_payout_transfer_pays_nothing_and_changes_nothing() {
    let t = setup();
    let id = t.ready();
    // The issuer freezes the supplier's USDC: the transfer fails, so the whole call fails.
    t.sac.set_authorized(&t.supplier, &false);
    assert!(t.c.try_execute_payment(&t.agent, &id, &inv(&t.env, 0xbb)).is_err());
    assert!(!t.c.get_order(&id).paid);
    assert_eq!(t.bal(&t.c.address), PRICE);
    t.sac.set_authorized(&t.supplier, &true);
    assert_eq!(t.pay(id, &t.agent), Verdict::Cleared);
}

// ---------- refunds and dates ----------

#[test]
fn the_buyer_can_refund_freely_until_the_supplier_accepts() {
    let t = setup();
    let before = t.bal(&t.admin);
    let id = t.c.create_order(&t.new_order(None));
    t.c.refund(&id);
    assert_eq!(t.bal(&t.admin), before);
    refused!(t.c.try_accept_order(&t.supplier, &id, &DUE, &t.rep), Error::OrderClosed);
    let id2 = t.order();
    refused!(t.c.try_refund(&id2), Error::RefundLocked);
}

#[test]
fn after_the_date_an_unready_order_takes_nothing_new_and_the_buyer_can_refund() {
    let t = setup();
    let id = t.order();
    t.at(DUE + 1);
    let h = rules::commit_hash(&t.env, id, 0, &t.receiver, QTY, &salt(&t.env, 1));
    refused!(t.c.try_commit_count(&t.receiver, &id, &h), Error::PastDeadline);
    refused!(t.c.try_submit_invoice(&t.agent, &id, &inv(&t.env, 0xaa), &PRICE), Error::PastDeadline);
    let before = t.bal(&t.admin);
    t.c.refund(&id);
    assert_eq!(t.bal(&t.admin), before + PRICE);
}

#[test]
fn the_invoice_deadline_is_inclusive_to_the_second() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.at(DUE);
    t.invoice(id, PRICE);
    t.at(DUE + 7 * DAY);
    t.approve(id, PRICE);
    t.at(DUE + 7 * DAY + 1);
    refused!(t.c.try_approve_invoice(&t.supplier, &id, &inv(&t.env, 0xaa), &PRICE), Error::PastDeadline);
}

#[test]
fn a_confirmed_delivery_with_an_approved_invoice_cannot_be_pulled_back() {
    let t = setup();
    let id = t.ready();
    t.at(DUE + 30 * DAY);
    refused!(t.c.try_refund(&id), Error::RefundLocked);
    assert_eq!(t.pay(id, &t.supplier), Verdict::Cleared);
}

#[test]
fn a_confirmed_delivery_gets_a_grace_week_and_the_supplier_can_invoice_it_itself() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    // The buyer's agent never invoices. Past the date, the buyer still cannot refund for a week.
    t.at(DUE + 3 * DAY);
    refused!(t.c.try_refund(&id), Error::RefundLocked);
    refused!(t.c.try_supplier_invoice(&t.supplier, &id, &inv(&t.env, 0x55), &(PRICE - 1)), Error::NotFullAmount);
    t.c.supplier_invoice(&t.supplier, &id, &inv(&t.env, 0x55), &PRICE);
    assert_eq!(t.pay(id, &t.supplier), Verdict::Cleared);
    assert_eq!(t.bal(&t.supplier), PRICE);
}

#[test]
fn after_the_grace_week_an_uninvoiced_delivery_can_be_refunded() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.at(DUE + 7 * DAY + 1);
    t.c.refund(&id);
    assert!(t.c.get_order(&id).refunded);
}

#[test]
fn the_supplier_invoices_only_a_confirmed_delivery() {
    let t = setup();
    let id = t.order();
    refused!(t.c.try_supplier_invoice(&t.supplier, &id, &inv(&t.env, 0x55), &PRICE), Error::DeliveryNotConfirmed);
    t.count(id, 90, QTY);
    refused!(t.c.try_supplier_invoice(&t.supplier, &id, &inv(&t.env, 0x55), &PRICE), Error::DeliveryNotConfirmed);
    refused!(t.c.try_supplier_invoice(&t.stranger, &id, &inv(&t.env, 0x55), &PRICE), Error::NotSupplier);
}

#[test]
fn a_wrong_amount_or_junk_invoice_from_the_agent_cannot_block_the_supplier() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.invoice(id, PRICE / 10);
    t.c.supplier_invoice(&t.supplier, &id, &inv(&t.env, 0x55), &PRICE);
    let o = t.c.get_order(&id);
    assert_eq!(o.invoice.get().unwrap().submitted_by, t.supplier);
    assert_eq!(t.pay(id, &t.supplier), Verdict::Cleared);
    // But an invoice the supplier already approved cannot be replaced this way.
    let id2 = t.ready();
    refused!(t.c.try_supplier_invoice(&t.supplier, &id2, &inv(&t.env, 0x55), &PRICE), Error::InvoiceExists);
}

#[test]
fn the_supplier_can_release_the_money_to_the_buyer() {
    let t = setup();
    let id = t.order();
    let before = t.bal(&t.admin);
    refused!(t.c.try_release_to_buyer(&t.stranger, &id), Error::NotSupplier);
    t.c.release_to_buyer(&t.supplier, &id);
    assert_eq!(t.bal(&t.admin), before + PRICE);
}

#[test]
fn the_date_is_agreed_by_both_sides_and_proposals_expire_and_can_be_withdrawn() {
    let t = setup();
    let id = t.c.create_order(&t.new_order(None));
    // Before the supplier accepts, the buyer moves the date alone.
    t.c.change_date(&t.admin, &id, &(DUE + DAY));
    refused!(t.c.try_accept_order(&t.supplier, &id, &DUE, &t.rep), Error::DateChanged);
    t.c.accept_order(&t.supplier, &id, &(DUE + DAY), &t.rep);
    // After, one side proposes and the other confirms.
    t.c.change_date(&t.admin, &id, &(DUE + 2 * DAY));
    assert_eq!(t.c.get_order(&id).invoice_by, DUE + DAY, "a proposal alone changes nothing");
    t.c.change_date(&t.admin, &id, &(DUE + 2 * DAY));
    assert_eq!(t.c.get_order(&id).invoice_by, DUE + DAY, "the same side twice changes nothing");
    t.c.change_date(&t.supplier, &id, &(DUE + 2 * DAY));
    assert_eq!(t.c.get_order(&id).invoice_by, DUE + 2 * DAY);
    // Withdraw a proposal by proposing the current date.
    t.c.change_date(&t.supplier, &id, &(DUE + 5 * DAY));
    t.c.change_date(&t.supplier, &id, &(DUE + 2 * DAY));
    assert!(t.c.get_order(&id).date_proposal.get().is_none());
    // A proposal lapses after a week.
    t.c.change_date(&t.admin, &id, &(DUE + 6 * DAY));
    t.at(t.now() + 8 * DAY);
    t.c.change_date(&t.supplier, &id, &(DUE + 6 * DAY));
    assert_eq!(t.c.get_order(&id).invoice_by, DUE + 2 * DAY, "a lapsed proposal cannot be confirmed");
    refused!(t.c.try_change_date(&t.stranger, &id, &(DUE + 9 * DAY)), Error::NotOrderParty);
    refused!(t.c.try_change_date(&t.admin, &id, &(t.now() - 1)), Error::BadDate);
}

// ---------- disputes and the referee ----------

#[test]
fn the_buyers_counters_cannot_stall_a_delivered_order_into_a_refund() {
    let t = setup();
    let id = t.order();
    t.seal(id, &t.receiver, 10, 1); // the receiver seals a false count
    t.seal(id, &t.rep, QTY, 2);
    t.unseal(id, &t.rep, QTY, 2); // and never unseals
    t.at(DUE + 30 * DAY);
    refused!(t.c.try_refund(&id), Error::RefundLocked);
}

#[test]
fn once_both_gate_counters_sealed_a_recount_cannot_wipe_the_dispute_into_a_refund() {
    let t = setup();
    let id = t.order();
    t.count(id, 10, QTY);
    t.c.recount(&t.admin, &id);
    t.at(DUE + 30 * DAY);
    refused!(t.c.try_refund(&id), Error::RefundLocked);
}

#[test]
fn without_the_reps_count_the_buyer_can_still_refund_after_the_date() {
    let t = setup();
    let id = t.order();
    t.seal(id, &t.receiver, QTY, 1);
    t.at(DUE + 1);
    t.c.refund(&id);
    assert!(t.c.get_order(&id).refunded);
}

#[test]
fn the_referee_rules_only_on_a_real_dispute_and_can_send_the_money_back() {
    let t = setup();
    let id = t.order();
    refused!(t.c.try_rule(&t.referee, &id, &Ruling::Refund), Error::NoDispute);
    t.count(id, 10, QTY);
    refused!(t.c.try_rule(&t.stranger, &id, &Ruling::Refund), Error::NotReferee);
    refused!(t.c.try_rule(&t.admin, &id, &Ruling::Refund), Error::NotReferee);
    let before = t.bal(&t.admin);
    t.c.rule(&t.referee, &id, &Ruling::Refund);
    assert_eq!(t.bal(&t.admin), before + PRICE);
    assert!(t.c.get_order(&id).refunded);
}

#[test]
fn a_delivered_ruling_settles_the_counts_and_gives_one_week_to_invoice() {
    let t = setup();
    let id = t.order();
    let id2 = t.order();
    t.count(id, 10, QTY);
    t.count(id2, 10, QTY);
    t.at(DUE - DAY);
    t.c.rule(&t.referee, &id, &Ruling::Delivered);
    let by = t.c.get_order(&id).invoice_by;
    assert_eq!(by, t.now() + 7 * DAY, "the later of the date and the ruling plus a week");
    t.at(by);
    t.c.supplier_invoice(&t.supplier, &id, &inv(&t.env, 0x55), &PRICE);
    assert_eq!(t.pay(id, &t.supplier), Verdict::Cleared);
    t.c.rule(&t.referee, &id2, &Ruling::Delivered);
    t.at(t.c.get_order(&id2).invoice_by + 1);
    refused!(t.c.try_supplier_invoice(&t.supplier, &id2, &inv(&t.env, 0x55), &PRICE), Error::PastDeadline);
}

#[test]
fn an_early_delivered_ruling_keeps_the_agreed_date_and_nothing_later() {
    let t = setup();
    let id = t.order();
    t.count(id, 10, QTY);
    t.c.rule(&t.referee, &id, &Ruling::Delivered);
    assert_eq!(t.c.get_order(&id).invoice_by, DUE);
}

#[test]
fn a_silent_referee_can_be_replaced_only_by_both_sides() {
    let t = setup();
    let id = t.order();
    let new_ref = Address::generate(&t.env);
    t.c.change_referee(&t.admin, &id, &new_ref);
    assert_eq!(t.c.get_order(&id).referee, t.referee);
    t.c.change_referee(&t.supplier, &id, &new_ref);
    assert_eq!(t.c.get_order(&id).referee, new_ref);
    for bad in [&t.admin, &t.supplier, &t.receiver, &t.agent, &t.rep] {
        refused!(t.c.try_change_referee(&t.admin, &id, bad), Error::BadReferee);
    }
    // A side withdraws its own proposal by proposing the current referee.
    let third = Address::generate(&t.env);
    t.c.change_referee(&t.supplier, &id, &third);
    t.c.change_referee(&t.supplier, &id, &new_ref);
    assert!(t.c.get_order(&id).referee_proposal.get().is_none());
}

#[test]
fn a_dispute_nobody_settles_can_be_returned_after_ninety_days_and_only_a_dispute() {
    let t = setup();
    let id = t.order();
    let id2 = t.order();
    t.count(id, 10, QTY);
    t.at(DUE + BACKSTOP_SECS);
    refused!(t.c.try_backstop_refund(&t.supplier, &id), Error::BackstopNotYet);
    t.at(DUE + BACKSTOP_SECS + 1);
    refused!(t.c.try_backstop_refund(&t.stranger, &id), Error::NotOrderParty);
    let before = t.bal(&t.admin);
    t.c.backstop_refund(&t.supplier, &id);
    assert_eq!(t.bal(&t.admin), before + PRICE);
    t.at(t.now() + BACKSTOP_SECS * 2);
    refused!(t.c.try_backstop_refund(&t.admin, &id2), Error::NoDispute);
}

// ---------- people and roles ----------

#[test]
fn order_counters_must_be_listed_people_in_the_right_roles() {
    let t = setup();
    let mut p = t.new_order(None);
    p.receiver = t.approver.clone();
    refused!(t.c.try_create_order(&p), Error::BadOrderSigners);
    let mut p = t.new_order(Some(t.receiver.clone()));
    p.approver = Some(t.receiver.clone());
    refused!(t.c.try_create_order(&p), Error::BadOrderSigners);
    let p = t.new_order(Some(t.other_signer.clone()));
    refused!(t.c.try_create_order(&p), Error::BadOrderSigners);
    let mut p = t.new_order(None);
    p.receiver = t.stranger.clone();
    refused!(t.c.try_create_order(&p), Error::BadOrderSigners);
    refused!(t.c.try_add_signer(&t.stranger, &Role::SupplierRep), Error::BadOrderSigners);
}

#[test]
fn the_agent_and_the_supplier_are_never_one_account_nor_the_buyer_and_the_supplier() {
    let t = setup();
    t.c.add_agent(&t.supplier);
    let mut p = t.new_order(None);
    p.agent = t.supplier.clone();
    refused!(t.c.try_create_order(&p), Error::AgentIsSupplier);
    t.c.register_supplier(&t.admin);
    let mut p = t.new_order(None);
    p.supplier = t.admin.clone();
    refused!(t.c.try_create_order(&p), Error::BuyerIsSupplier);
}

#[test]
fn the_buyer_admin_is_never_one_of_its_own_counters_and_counters_are_not_supplier_or_agent() {
    let t = setup();
    t.c.add_signer(&t.admin, &Role::Receiver);
    let mut p = t.new_order(None);
    p.receiver = t.admin.clone();
    refused!(t.c.try_create_order(&p), Error::BadOrderSigners);
    t.c.add_signer(&t.agent, &Role::Receiver);
    let mut p = t.new_order(None);
    p.receiver = t.agent.clone();
    refused!(t.c.try_create_order(&p), Error::BadOrderSigners);
}

#[test]
fn referee_and_rep_must_be_independent_and_orders_need_a_quantity_and_money() {
    let t = setup();
    for bad in [&t.admin, &t.supplier, &t.receiver, &t.agent] {
        let mut p = t.new_order(None);
        p.referee = bad.clone();
        refused!(t.c.try_create_order(&p), Error::BadReferee);
    }
    let mut p = t.new_order(None);
    p.expected_qty = 0;
    refused!(t.c.try_create_order(&p), Error::ZeroQuantity);
    let mut p = t.new_order(None);
    p.amount = 0;
    refused!(t.c.try_create_order(&p), Error::ZeroAmount);
    let mut p = t.new_order(None);
    p.invoice_by = t.now();
    refused!(t.c.try_create_order(&p), Error::BadDate);
    let id = t.c.create_order(&t.new_order(None));
    for bad in [&t.admin, &t.receiver, &t.referee, &t.agent] {
        refused!(t.c.try_accept_order(&t.supplier, &id, &DUE, bad), Error::BadRep);
    }
    refused!(t.c.try_accept_order(&t.stranger, &id, &DUE, &t.rep), Error::NotSupplier);
    t.c.accept_order(&t.supplier, &id, &DUE, &t.rep);
    refused!(t.c.try_accept_order(&t.supplier, &id, &DUE, &t.rep), Error::AlreadyAccepted);
}

#[test]
fn a_new_order_needs_a_listed_agent_and_a_known_supplier() {
    let t = setup();
    let mut p = t.new_order(None);
    p.agent = t.stranger.clone();
    refused!(t.c.try_create_order(&p), Error::NotAgent);
    let mut p = t.new_order(None);
    p.supplier = t.stranger.clone();
    refused!(t.c.try_create_order(&p), Error::UnknownSupplier);
}

// ---------- removing the agent ----------

#[test]
fn a_removed_agent_is_refused_at_once() {
    let t = setup();
    let id = t.order();
    t.c.remove_agent(&t.agent);
    assert!(!t.c.is_agent(&t.agent));
    refused!(t.c.try_submit_invoice(&t.agent, &id, &inv(&t.env, 0xaa), &PRICE), Error::NotAgent);
}

#[test]
fn a_removed_agents_invoice_is_never_paid_as_the_agents_whoever_asks() {
    let t = setup();
    let id = t.order();
    t.count(id, QTY, QTY);
    t.invoice(id, PRICE);
    t.c.remove_agent(&t.agent);
    refused!(t.c.try_execute_payment(&t.agent, &id, &inv(&t.env, 0xbb)), Error::AgentNotListed);
    refused!(t.c.try_execute_payment(&t.admin, &id, &inv(&t.env, 0xbb)), Error::AgentNotListed);
    refused!(t.c.try_execute_payment(&t.supplier, &id, &inv(&t.env, 0xbb)), Error::AgentNotListed);
}

#[test]
fn the_buyer_cannot_lock_an_approved_payment_by_removing_its_agent() {
    let t = setup();
    let id = t.ready();
    t.c.remove_agent(&t.agent);
    t.at(DUE + 30 * DAY);
    refused!(t.c.try_refund(&id), Error::RefundLocked);
    assert_eq!(t.pay(id, &t.supplier), Verdict::Cleared, "the supplier takes over the invoice it approved");
    assert_eq!(t.c.get_order(&id).invoice.get().unwrap().submitted_by, t.supplier, "and the record shows the takeover");
    assert_eq!(t.bal(&t.supplier), PRICE);
}

#[test]
fn a_takeover_before_the_hold_is_recorded_and_the_rules_still_hold() {
    let t = setup();
    let id = t.ready();
    t.c.set_payout(&t.supplier, &t.stranger);
    t.c.remove_agent(&t.agent);
    assert_eq!(t.pay(id, &t.supplier), Verdict::Held);
    assert_eq!(t.c.get_order(&id).invoice.get().unwrap().submitted_by, t.supplier);
    assert_eq!(t.codes(id), [Code::HeldPayoutCoolOff]);
}

// ---------- the buyer admin ----------

#[test]
fn the_admin_is_handed_over_in_two_steps_and_refunds_go_back_to_the_funder() {
    let t = setup();
    let id = t.c.create_order(&t.new_order(None));
    let new_admin = Address::generate(&t.env);
    refused!(t.c.try_accept_admin(&new_admin), Error::NotPendingAdmin);
    t.c.propose_admin(&new_admin);
    assert_eq!(t.c.config().admin, t.admin, "nothing changes until the new account accepts");
    refused!(t.c.try_accept_admin(&t.stranger), Error::NotPendingAdmin);
    t.c.accept_admin(&new_admin);
    assert_eq!(t.c.config().admin, new_admin);
    assert!(t.c.config().pending_admin.is_none());
    let before = t.bal(&t.admin);
    t.c.refund(&id);
    assert_eq!(t.bal(&t.admin), before + PRICE, "the money goes back to whoever funded the order");
    assert_eq!(t.bal(&new_admin), 0);
}

#[test]
fn proposing_the_current_admin_cancels_a_handover() {
    let t = setup();
    let other = Address::generate(&t.env);
    t.c.propose_admin(&other);
    t.c.propose_admin(&t.admin);
    refused!(t.c.try_accept_admin(&other), Error::NotPendingAdmin);
}

#[test]
fn the_hold_must_be_in_range() {
    let env = Env::default();
    let a = Address::generate(&env);
    let tok = Address::generate(&env);
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(
        || env.register(Escrow, (a.clone(), tok.clone(), MIN_HOLD_SECS - 1))
    ))
    .is_err());
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(
        || env.register(Escrow, (a.clone(), tok.clone(), MAX_HOLD_SECS + 1))
    ))
    .is_err());
    env.register(Escrow, (a, tok, MIN_HOLD_SECS));
}

#[test]
fn preview_payment_tells_any_caller_what_would_happen_without_changing_anything() {
    let t = setup();
    let id = t.order();
    let p = t.c.preview_payment(&id);
    assert_eq!(p.verdict, Verdict::Held);
    assert_eq!(p.codes.iter().collect::<std::vec::Vec<_>>(), [Code::HeldNoInvoice, Code::HeldOneSignature]);
    let id2 = t.ready();
    assert_eq!(t.c.preview_payment(&id2).verdict, Verdict::Cleared);
    assert!(!t.c.get_order(&id2).paid, "a preview pays nothing");
}

#[test]
fn every_order_has_a_title_of_1_to_64_bytes_and_keeps_it() {
    let t = setup();
    let mut p = t.new_order(None);
    p.title = String::from_str(&t.env, "");
    refused!(t.c.try_create_order(&p), Error::BadTitle);
    let mut p = t.new_order(None);
    p.title = String::from_str(&t.env, &"x".repeat(65));
    refused!(t.c.try_create_order(&p), Error::BadTitle);
    let mut p = t.new_order(None);
    let sixty_four = "y".repeat(64);
    p.title = String::from_str(&t.env, &sixty_four);
    let id = t.c.create_order(&p);
    assert_eq!(t.c.get_order(&id).title, String::from_str(&t.env, &sixty_four));
    let id = t.c.create_order(&t.new_order(None));
    assert_eq!(t.c.get_order(&id).title, String::from_str(&t.env, "Rice, 50 kg bag x10"));
}

#[test]
fn the_referee_rules_only_on_unsealed_counts_or_after_the_date() {
    let t = setup();
    // Both sealed, none unsealed: no ruling yet.
    let id = t.order();
    t.seal(id, &t.receiver, 90, 1);
    t.seal(id, &t.rep, QTY, 2);
    refused!(t.c.try_rule(&t.referee, &id, &Ruling::Delivered), Error::CountsStillSealed);
    refused!(t.c.try_rule(&t.referee, &id, &Ruling::Refund), Error::CountsStillSealed);
    // One unsealed: still no ruling.
    t.unseal(id, &t.rep, QTY, 2);
    refused!(t.c.try_rule(&t.referee, &id, &Ruling::Delivered), Error::CountsStillSealed);
    // Both unsealed and they disagree: the referee can rule.
    t.unseal(id, &t.receiver, 90, 1);
    t.c.rule(&t.referee, &id, &Ruling::Delivered);
    assert!(t.c.get_order(&id).ruled_delivered);

    // Both unsealed and they agree with the order: nothing to rule on.
    let ok = t.order();
    t.count(ok, QTY, QTY);
    refused!(t.c.try_rule(&t.referee, &ok, &Ruling::Refund), Error::NoDispute);
}

#[test]
fn a_counter_who_never_unseals_cannot_freeze_the_money_past_the_date() {
    let t = setup();
    let id = t.order();
    t.seal(id, &t.receiver, 10, 1); // seals a false count and never unseals
    t.seal(id, &t.rep, QTY, 2);
    t.unseal(id, &t.rep, QTY, 2);
    t.at(DUE);
    refused!(t.c.try_rule(&t.referee, &id, &Ruling::Delivered), Error::CountsStillSealed);
    t.at(DUE + 1);
    t.c.rule(&t.referee, &id, &Ruling::Delivered);
    assert!(t.c.get_order(&id).ruled_delivered);
}

#[cfg(feature = "mainnet")]
#[test]
fn the_mainnet_build_refuses_a_hold_under_24_hours() {
    let env = Env::default();
    let a = Address::generate(&env);
    let tok = Address::generate(&env);
    for short in [60, 24 * 3600 - 1] {
        assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(
            || env.register(Escrow, (a.clone(), tok.clone(), short as u64))
        ))
        .is_err());
    }
}

//! The payment rules, as pure functions with no storage access.
//!
//! `lib.rs` gathers the facts from contract storage and calls `decide`; this module alone
//! decides CLEARED or HELD. Keeping it pure means every rule can be read on one screen and
//! tested on its own.

// Every hold code starts with "Held": the name says what it is.
#![allow(clippy::enum_variant_names)]

use soroban_sdk::{contracttype, xdr::ToXdr, Address, Bytes, BytesN, Env, Vec};

/// Reason codes. Each one fires on exactly one rule.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Code {
    /// No invoice has been submitted for the order.
    HeldNoInvoice = 1,
    /// The two gate counts are not both unsealed: the buyer's receiver and the supplier's delivery rep.
    HeldOneSignature = 2,
    /// An unsealed count differs from the ordered quantity (the receiver's, the rep's, or the approver's).
    HeldCountMismatch = 3,
    /// The invoice amount is not the escrowed order amount.
    HeldAmountMismatch = 4,
    /// The supplier has not approved this exact invoice (by its hash) for this exact amount.
    HeldNoSupplierApproval = 5,
    /// The supplier's payout account changed less than the hold period ago.
    HeldPayoutCoolOff = 6,
    /// A named approver has not unsealed, and the hold period since the gate counts has not passed.
    HeldApproverWindow = 7,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Verdict {
    Cleared = 1,
    Held = 2,
}

/// Who counts a delivery. The receiver (at the gate) and the approver (inside) are chosen by
/// the buyer; the delivery rep is chosen by the supplier when it accepts the order.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Role {
    Receiver = 1,
    Approver = 2,
    SupplierRep = 3,
}

/// One unsealed blind count: who, in which role, and the number.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RevealedCount {
    pub signer: Address,
    pub role: Role,
    pub qty: u64,
}

/// Everything the rules look at, gathered by the contract.
pub struct Facts<'a> {
    pub expected_qty: u64,
    pub order_amount: i128,
    /// Invoice amount, if an invoice was submitted.
    pub invoice_amount: Option<i128>,
    /// True when the supplier approved the hash AND the amount of the submitted invoice.
    pub supplier_approved: bool,
    pub reveals: &'a Vec<RevealedCount>,
    /// The order's referee ruled that the goods were delivered (settles a count dispute).
    pub ruled_delivered: bool,
    /// The order names an approver (a second buyer-side counter inside).
    pub approver_named: bool,
    /// When the receiver's and the rep's counts were both unsealed (seconds), if they were.
    pub gate_counted_at: Option<u64>,
    /// When the supplier's payout account was last set (seconds).
    pub payout_set_at: u64,
    pub now: u64,
    pub hold_secs: u64,
}

pub fn count_of(reveals: &Vec<RevealedCount>, role: Role) -> Option<u64> {
    reveals.iter().find(|r| r.role == role).map(|r| r.qty)
}

/// Delivery is confirmed when the buyer's receiver (at the gate) and the supplier's delivery
/// rep both unsealed the ordered quantity, and the buyer's approver (inside), if it unsealed,
/// agrees. Each side has a counter the other side does not choose. The approver can stop a
/// payment only by unsealing a different number, never by staying silent.
pub fn delivery_confirmed(reveals: &Vec<RevealedCount>, expected_qty: u64) -> bool {
    count_of(reveals, Role::Receiver) == Some(expected_qty)
        && count_of(reveals, Role::SupplierRep) == Some(expected_qty)
        && count_of(reveals, Role::Approver).is_none_or(|q| q == expected_qty)
}

/// Applies every rule and returns the verdict with all codes that fired, in rule order.
pub fn decide(env: &Env, f: &Facts) -> (Verdict, Vec<Code>) {
    let mut codes = Vec::new(env);
    if f.invoice_amount.is_none() {
        codes.push_back(Code::HeldNoInvoice);
    }
    if !f.ruled_delivered {
        if count_of(f.reveals, Role::Receiver).is_none() || count_of(f.reveals, Role::SupplierRep).is_none() {
            codes.push_back(Code::HeldOneSignature);
        }
        if f.reveals.iter().any(|r| r.qty != f.expected_qty) {
            codes.push_back(Code::HeldCountMismatch);
        }
        // A named approver gets the hold period after the gate counts to unseal, so a receiver
        // and driver who agree cannot be paid before the approver has counted. Silence never
        // blocks for longer than that.
        if f.approver_named && count_of(f.reveals, Role::Approver).is_none() {
            if let Some(t) = f.gate_counted_at {
                if f.now < t.saturating_add(f.hold_secs) {
                    codes.push_back(Code::HeldApproverWindow);
                }
            }
        }
    }
    if let Some(amount) = f.invoice_amount {
        if amount != f.order_amount {
            codes.push_back(Code::HeldAmountMismatch);
        }
    }
    if f.invoice_amount.is_some() && !f.supplier_approved {
        codes.push_back(Code::HeldNoSupplierApproval);
    }
    if f.now < f.payout_set_at.saturating_add(f.hold_secs) {
        codes.push_back(Code::HeldPayoutCoolOff);
    }
    let verdict = if codes.is_empty() { Verdict::Cleared } else { Verdict::Held };
    (verdict, codes)
}

/// The bytes a signer hashes to seal a blind count:
/// `"CTP-count/stellar-v1" ‖ order_id (u64 BE) ‖ round (u8) ‖ signer (Address as ScVal XDR) ‖ qty (u64 BE) ‖ salt (32 bytes)`.
/// The signer's own address is inside the seal, so a seal copied from another signer never
/// opens for anyone else. The count round is inside too, so a seal from an earlier round
/// (whose count is already public) cannot be reused after a recount.
pub fn commit_preimage(env: &Env, order_id: u64, round: u32, signer: &Address, qty: u64, salt: &BytesN<32>) -> Bytes {
    let mut out = Bytes::from_slice(env, b"CTP-count/stellar-v1");
    out.extend_from_array(&order_id.to_be_bytes());
    out.push_back(round as u8);
    out.append(&signer.clone().to_xdr(env));
    out.extend_from_array(&qty.to_be_bytes());
    out.append(&Bytes::from(salt.clone()));
    out
}

/// SHA-256 of the seal preimage: what `commit_count` stores and `reveal_count` checks.
pub fn commit_hash(env: &Env, order_id: u64, round: u32, signer: &Address, qty: u64, salt: &BytesN<32>) -> BytesN<32> {
    env.crypto().sha256(&commit_preimage(env, order_id, round, signer, qty, salt)).into()
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soroban_sdk::{testutils::Address as _, vec};

    const H72: u64 = 72 * 3600;

    struct Who {
        a: Address,
        b: Address,
        c: Address,
    }

    fn who(env: &Env) -> Who {
        Who { a: Address::generate(env), b: Address::generate(env), c: Address::generate(env) }
    }

    fn r(signer: &Address, role: Role, qty: u64) -> RevealedCount {
        RevealedCount { signer: signer.clone(), role, qty }
    }

    fn facts<'a>(reveals: &'a Vec<RevealedCount>) -> Facts<'a> {
        Facts {
            expected_qty: 100,
            order_amount: 1_250,
            invoice_amount: Some(1_250),
            supplier_approved: true,
            reveals,
            ruled_delivered: false,
            approver_named: false,
            gate_counted_at: Some(0),
            payout_set_at: 0,
            now: H72,
            hold_secs: H72,
        }
    }

    fn codes(env: &Env, f: &Facts) -> std::vec::Vec<Code> {
        decide(env, f).1.iter().collect()
    }

    #[test]
    fn clears_when_every_rule_passes() {
        let env = Env::default();
        let w = who(&env);
        let rv = vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::SupplierRep, 100)];
        assert_eq!(decide(&env, &facts(&rv)).0, Verdict::Cleared);
        assert!(codes(&env, &facts(&rv)).is_empty());
    }

    #[test]
    fn one_signature_or_two_buyer_counts_are_held() {
        let env = Env::default();
        let w = who(&env);
        let one = vec![&env, r(&w.a, Role::Receiver, 100)];
        assert_eq!(codes(&env, &facts(&one)), [Code::HeldOneSignature]);
        let buyer_only = vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::Approver, 100)];
        assert_eq!(codes(&env, &facts(&buyer_only)), [Code::HeldOneSignature]);
        let rep_only = vec![&env, r(&w.b, Role::SupplierRep, 100)];
        assert_eq!(codes(&env, &facts(&rep_only)), [Code::HeldOneSignature]);
    }

    #[test]
    fn an_approver_who_disagrees_holds_and_a_silent_one_cannot_block() {
        let env = Env::default();
        let w = who(&env);
        let silent = vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::SupplierRep, 100)];
        assert!(delivery_confirmed(&silent, 100));
        let disagree =
            vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::SupplierRep, 100), r(&w.c, Role::Approver, 95)];
        assert_eq!(codes(&env, &facts(&disagree)), [Code::HeldCountMismatch]);
        assert!(!delivery_confirmed(&disagree, 100));
    }

    #[test]
    fn a_referee_ruling_settles_the_counts_but_not_the_invoice() {
        let env = Env::default();
        let w = who(&env);
        let rv = vec![&env, r(&w.a, Role::Receiver, 40), r(&w.b, Role::SupplierRep, 100)];
        let mut f = facts(&rv);
        assert_eq!(codes(&env, &f), [Code::HeldCountMismatch]);
        f.ruled_delivered = true;
        assert_eq!(decide(&env, &f).0, Verdict::Cleared);
        f.supplier_approved = false;
        assert_eq!(codes(&env, &f), [Code::HeldNoSupplierApproval]);
    }

    #[test]
    fn counts_that_agree_with_each_other_but_not_the_order_are_held() {
        let env = Env::default();
        let w = who(&env);
        let rv = vec![&env, r(&w.a, Role::Receiver, 80), r(&w.b, Role::SupplierRep, 80)];
        assert_eq!(codes(&env, &facts(&rv)), [Code::HeldCountMismatch]);
    }

    #[test]
    fn no_invoice_wrong_amount_and_no_approval_are_held() {
        let env = Env::default();
        let w = who(&env);
        let rv = vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::SupplierRep, 100)];
        let mut f = facts(&rv);
        f.invoice_amount = None;
        assert_eq!(codes(&env, &f), [Code::HeldNoInvoice]);
        f.invoice_amount = Some(12_500);
        assert_eq!(codes(&env, &f), [Code::HeldAmountMismatch]);
        f.invoice_amount = Some(1_250);
        f.supplier_approved = false;
        assert_eq!(codes(&env, &f), [Code::HeldNoSupplierApproval]);
    }

    #[test]
    fn a_new_payout_account_waits_the_full_hold_and_cannot_overflow() {
        let env = Env::default();
        let w = who(&env);
        let rv = vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::SupplierRep, 100)];
        let mut f = facts(&rv);
        f.payout_set_at = 10;
        f.now = 10 + H72 - 1;
        assert_eq!(codes(&env, &f), [Code::HeldPayoutCoolOff]);
        f.now = 10 + H72;
        assert_eq!(decide(&env, &f).0, Verdict::Cleared);
        f.payout_set_at = u64::MAX;
        assert_eq!(codes(&env, &f), [Code::HeldPayoutCoolOff]);
    }

    #[test]
    fn every_failing_rule_is_reported_in_order() {
        let env = Env::default();
        let rv: Vec<RevealedCount> = Vec::new(&env);
        let mut f = facts(&rv);
        f.invoice_amount = None;
        f.payout_set_at = f.now;
        assert_eq!(codes(&env, &f), [Code::HeldNoInvoice, Code::HeldOneSignature, Code::HeldPayoutCoolOff]);
    }

    #[test]
    fn a_named_approver_gets_the_hold_period_after_the_gate_counts() {
        let env = Env::default();
        let w = who(&env);
        let rv = vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::SupplierRep, 100)];
        let mut f = facts(&rv);
        f.approver_named = true;
        f.gate_counted_at = Some(H72);
        f.now = H72 + 1;
        assert_eq!(codes(&env, &f), [Code::HeldApproverWindow]);
        f.now = H72 + H72;
        assert_eq!(decide(&env, &f).0, Verdict::Cleared, "silence blocks no longer than the window");
        let with_approver =
            vec![&env, r(&w.a, Role::Receiver, 100), r(&w.b, Role::SupplierRep, 100), r(&w.c, Role::Approver, 100)];
        let mut g = facts(&with_approver);
        g.approver_named = true;
        g.gate_counted_at = Some(H72);
        g.now = H72 + 1;
        assert_eq!(decide(&env, &g).0, Verdict::Cleared, "an approver who unseals ends the window at once");
    }

    #[test]
    fn the_seal_binds_the_order_the_round_the_signer_and_the_count() {
        let env = Env::default();
        let w = who(&env);
        let salt = BytesN::from_array(&env, &[9u8; 32]);
        let base = commit_hash(&env, 7, 0, &w.a, 100, &salt);
        assert_eq!(base, commit_hash(&env, 7, 0, &w.a, 100, &salt));
        assert_ne!(base, commit_hash(&env, 8, 0, &w.a, 100, &salt));
        assert_ne!(base, commit_hash(&env, 7, 1, &w.a, 100, &salt));
        assert_ne!(base, commit_hash(&env, 7, 0, &w.b, 100, &salt));
        assert_ne!(base, commit_hash(&env, 7, 0, &w.a, 101, &salt));
        assert_ne!(base, commit_hash(&env, 7, 0, &w.a, 100, &BytesN::from_array(&env, &[8u8; 32])));
    }
}

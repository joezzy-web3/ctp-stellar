//! Clear to Pay escrow contract for Stellar (Soroban).
//!
//! The buyer escrows USDC for an order. Two people on opposite sides of the gate, the buyer's
//! receiver and the supplier's delivery rep, seal and then unseal a blind count of what arrived.
//! An agent the buyer listed submits the invoice and asks for payment, but holds no power to pay:
//! the contract runs the rules in `rules.rs` and pays the supplier's payout account only on
//! CLEARED. Every decision, paid or not, is published as a `Decision` event.
//!
//! The AI asks. The contract decides.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN, Env, String, Vec,
};

pub mod rules;
use rules::Facts;
pub use rules::{Code, RevealedCount, Role, Verdict};

pub type OrderId = u64;

/// Allowed range for the payout hold: at most 30 days, and at least 1 minute on testnet
/// (so a full test run fits in one sitting) or 24 hours in a mainnet build.
#[cfg(not(feature = "mainnet"))]
pub const MIN_HOLD_SECS: u64 = 60;
#[cfg(feature = "mainnet")]
pub const MIN_HOLD_SECS: u64 = 24 * 3600;
pub const MAX_HOLD_SECS: u64 = 30 * 24 * 3600;
/// How many times the buyer or supplier can ask the signers to count again.
pub const MAX_RECOUNTS: u32 = 2;
/// An order's title, in bytes: what the order is for, so everyone named on it knows. The
/// payment checks never read it.
pub const MAX_TITLE_BYTES: u32 = 64;
/// A proposed date or referee change lapses after this long if the other side has not confirmed it.
pub const PROPOSAL_TTL_SECS: u64 = 7 * 24 * 3600;
/// After the referee rules the goods delivered, the supplier has at least this long to invoice.
pub const RULED_INVOICE_GRACE_SECS: u64 = 7 * 24 * 3600;
/// After a delivery both gate counters confirmed, the supplier has this long past the agreed
/// date to invoice (itself if the buyer's agent never does), and the buyer cannot refund meanwhile.
pub const CONFIRMED_INVOICE_GRACE_SECS: u64 = 7 * 24 * 3600;
/// A disputed order the referee never rules on can be returned to its funder by either side
/// this long after the invoice deadline, so no money stays locked for ever.
pub const BACKSTOP_SECS: u64 = 90 * 24 * 3600;
/// The furthest an agreed date can be from the moment it is set, so a mistyped date cannot
/// lock money for longer than anyone would wait.
pub const MAX_DATE_AHEAD_SECS: u64 = 365 * 24 * 3600;

/// Storage lifetime, in ledgers (about 5 seconds each). Every entry the contract touches is
/// kept alive for 90 days past its last use, so no live order can expire out of storage.
const DAY_LEDGERS: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const BUMP_TO: u32 = 90 * DAY_LEDGERS;

// ---------- stored types ----------

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Supplier {
    pub payout: Address,
    pub payout_set_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Commit {
    pub signer: Address,
    pub role: Role,
    pub hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invoice {
    /// Who submitted it: the order's agent, or the supplier itself (its own invoice or a takeover).
    pub submitted_by: Address,
    pub invoice_hash: BytesN<32>,
    pub amount: i128,
}

/// What the supplier approved: this exact invoice, for this exact amount.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Approval {
    pub invoice_hash: BytesN<32>,
    pub amount: i128,
}

/// The two sides of an order. A proposal belongs to a side, not to an account, so a change of
/// buyer admin cannot turn the buyer's own proposal into a confirmation.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Side {
    Buyer = 1,
    Supplier = 2,
}

/// A new "invoice by" date proposed by one side, waiting for the other side. It lapses at `expires`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DateProposal {
    pub by: Side,
    pub invoice_by: u64,
    pub expires: u64,
}

/// A new referee proposed by one side, waiting for the other.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RefereeProposal {
    pub by: Side,
    pub referee: Address,
    pub expires: u64,
}

/// A referee's ruling on a disputed delivery.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Ruling {
    /// The goods were delivered: the delivery counts as confirmed.
    Delivered = 1,
    /// They were not: the money goes back to whoever funded the order.
    Refund = 2,
}

// Optional records inside an order. Soroban's test tooling cannot convert `Option<Struct>`
// fields, so each optional record is a small two-variant enum with an `Option` view.
macro_rules! slot {
    ($slot:ident, $t:ty) => {
        #[contracttype]
        #[derive(Clone, Debug, PartialEq, Eq)]
        pub enum $slot {
            None,
            Some($t),
        }
        impl $slot {
            pub fn get(&self) -> Option<$t> {
                match self {
                    $slot::None => None,
                    $slot::Some(v) => Some(v.clone()),
                }
            }
        }
    };
}
slot!(InvoiceSlot, Invoice);
slot!(ApprovalSlot, Approval);
slot!(DateProposalSlot, DateProposal);
slot!(RefereeProposalSlot, RefereeProposal);

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Order {
    /// What the order is for, set once by the buyer. Read by people, never by the checks.
    pub title: String,
    pub supplier: Address,
    /// The buyer's counter at the gate.
    pub receiver: Address,
    /// An optional second buyer-side person who checks inside.
    pub approver: Option<Address>,
    pub expected_qty: u64,
    /// The escrowed amount, in the token's smallest unit (USDC: 7 decimals).
    pub amount: i128,
    pub commits: Vec<Commit>,
    pub reveals: Vec<RevealedCount>,
    pub invoice: InvoiceSlot,
    /// The invoice and amount the supplier approved from its own account.
    pub supplier_approval: ApprovalSlot,
    pub paid: bool,
    pub refunded: bool,
    /// The agreed deadline (unix seconds): by then delivery must be confirmed and an invoice approved.
    pub invoice_by: u64,
    /// The supplier accepted the order and its date from its own account (the PO acknowledgment).
    pub accepted: bool,
    pub date_proposal: DateProposalSlot,
    /// Recounts used so far (at most MAX_RECOUNTS). Also the current count round in every seal.
    pub recounts: u32,
    /// The one listed agent that may put an invoice on this order.
    pub agent: Address,
    /// The neutral referee named on the order, seen by the supplier before it accepts.
    pub referee: Address,
    /// The supplier's delivery rep, named by the supplier when it accepts. It counts at the gate.
    pub rep: Option<Address>,
    /// The account that funded the order; refunds go back to it.
    pub funder: Address,
    /// The referee ruled that the goods were delivered.
    pub ruled_delivered: bool,
    /// The supplier's rep sealed a count at least once. Stays true through recounts: from then
    /// on the supplier has a delivery on record, and only the referee can send the money back
    /// while the counts do not confirm it. The rep's seal alone is enough, so a receiver who
    /// never turns up cannot win the buyer a refund.
    pub rep_sealed: bool,
    /// When the receiver's and the rep's counts were both unsealed in this round.
    pub gate_counted_at: Option<u64>,
    pub referee_proposal: RefereeProposalSlot,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    PendingAdmin,
    Token,
    Hold,
    NextId,
    Signer(Address),
    Agent(Address),
    Supplier(Address),
    Order(OrderId),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotAdmin = 1,
    NotSupplier = 2,
    NotAgent = 3,
    UnknownOrder = 4,
    UnknownSupplier = 5,
    SupplierExists = 6,
    OrderClosed = 7,
    ZeroAmount = 8,
    BadHold = 9,
    /// The receiver and approver of an order must be two different, currently listed signers in those roles.
    BadOrderSigners = 10,
    /// Only the receiver, approver and rep named on the order can count it.
    NotOrderSigner = 11,
    AlreadyCommitted = 12,
    NoInvoice = 13,
    NotCommitted = 14,
    AlreadyRevealed = 15,
    /// Nobody unseals until both gate counters (receiver and the supplier's rep) have sealed.
    WaitingForSecondRole = 16,
    RevealDoesNotMatchCommit = 17,
    InvoiceExists = 18,
    /// The agreed date has passed: no new counts, invoices or approvals.
    PastDeadline = 19,
    /// The date must be in the future, and at most a year ahead.
    BadDate = 20,
    AlreadyAccepted = 21,
    OrderNotAccepted = 22,
    /// The supplier accepted and the money is locked: the buyer can take it back only after the
    /// date if the order was not ready to pay, or if the supplier releases it.
    RefundLocked = 23,
    /// The supplier approved this invoice for the full amount: only the supplier can reject it.
    InvoiceApprovedBySupplier = 24,
    /// A recount is only for two sealed gate counts that do not confirm the delivery.
    RecountNotNeeded = 25,
    NoRecountsLeft = 26,
    NotPendingAdmin = 27,
    /// Only the buyer or the supplier of this order can do this.
    NotOrderParty = 28,
    /// To accept, confirm the order's current date (it may have changed).
    DateChanged = 29,
    ZeroQuantity = 30,
    /// The referee must be someone other than the buyer, supplier, counters and agent.
    BadReferee = 31,
    /// The delivery rep must be someone other than the buyer, its counters, the referee and the agent.
    BadRep = 32,
    NotReferee = 33,
    /// A ruling is only for a delivery the supplier's rep counted that the counts do not confirm.
    NoDispute = 34,
    /// Only the agent named on the order can submit its invoice.
    NotOrderAgent = 35,
    /// The supplier can invoice an order itself only once the delivery is confirmed.
    DeliveryNotConfirmed = 36,
    /// An invoice the supplier submits itself must be for the full escrowed amount.
    NotFullAmount = 37,
    /// The backstop opens only 90 days after the invoice deadline, for a dispute nobody settled.
    BackstopNotYet = 38,
    /// The agent submits the invoice and the supplier approves it, so they are never one account.
    AgentIsSupplier = 39,
    /// The buyer admin pays and the supplier is paid, so they are never one account.
    BuyerIsSupplier = 40,
    /// The agent that submitted this invoice is no longer listed: only the supplier who
    /// approved it can take it over as its own.
    AgentNotListed = 41,
    BadAmount = 42,
    /// An order needs a title of 1 to 64 bytes.
    BadTitle = 43,
    /// The referee rules on evidence: once both gate counts are unsealed, or once the agreed
    /// date has passed with a count missing or still sealed.
    CountsStillSealed = 44,
    /// To accept, confirm the order's current referee (the buyer may have changed it).
    RefereeNotAgreed = 45,
    /// A payout account cannot be the escrow itself.
    BadPayout = 46,
}

// ---------- events ----------

#[contractevent]
pub struct SupplierRegistered {
    #[topic]
    pub supplier: Address,
    pub payout: Address,
    pub at: u64,
}

#[contractevent]
pub struct PayoutChanged {
    #[topic]
    pub supplier: Address,
    pub payout: Address,
    pub at: u64,
}

#[contractevent]
pub struct SignerSet {
    #[topic]
    pub account: Address,
    pub role: Role,
}

#[contractevent]
pub struct SignerRemoved {
    #[topic]
    pub account: Address,
}

#[contractevent]
pub struct AgentSet {
    #[topic]
    pub account: Address,
}

#[contractevent]
pub struct AgentRemoved {
    #[topic]
    pub account: Address,
}

#[contractevent]
pub struct AdminProposed {
    pub account: Address,
}

#[contractevent]
pub struct AdminChanged {
    pub from: Address,
    pub to: Address,
}

#[contractevent]
pub struct OrderCreated {
    #[topic]
    pub order_id: OrderId,
    pub title: String,
    pub supplier: Address,
    pub expected_qty: u64,
    pub amount: i128,
    pub invoice_by: u64,
    pub agent: Address,
    pub referee: Address,
}

#[contractevent]
pub struct OrderAccepted {
    #[topic]
    pub order_id: OrderId,
    pub invoice_by: u64,
    pub rep: Address,
}

#[contractevent]
pub struct CountCommitted {
    #[topic]
    pub order_id: OrderId,
    pub signer: Address,
    pub role: Role,
}

#[contractevent]
pub struct CountRevealed {
    #[topic]
    pub order_id: OrderId,
    pub signer: Address,
    pub role: Role,
    pub qty: u64,
}

#[contractevent]
pub struct RecountStarted {
    #[topic]
    pub order_id: OrderId,
    pub recount: u32,
    pub by: Address,
}

#[contractevent]
pub struct InvoiceSubmitted {
    #[topic]
    pub order_id: OrderId,
    pub agent: Address,
    pub invoice_hash: BytesN<32>,
    pub amount: i128,
}

#[contractevent]
pub struct InvoiceApproved {
    #[topic]
    pub order_id: OrderId,
    pub supplier: Address,
    pub invoice_hash: BytesN<32>,
    pub amount: i128,
}

#[contractevent]
pub struct InvoiceRejected {
    #[topic]
    pub order_id: OrderId,
    pub by: Address,
    pub invoice_hash: BytesN<32>,
}

/// The supplier invoiced its own confirmed delivery (the buyer's agent did not).
#[contractevent]
pub struct SupplierInvoiced {
    #[topic]
    pub order_id: OrderId,
    pub supplier: Address,
    pub invoice_hash: BytesN<32>,
    pub amount: i128,
}

/// The agent that submitted this invoice is no longer listed, so the supplier, who had
/// approved this exact invoice, took it over as its own.
#[contractevent]
pub struct InvoiceTakenOver {
    #[topic]
    pub order_id: OrderId,
    pub supplier: Address,
    pub agent: Address,
    pub invoice_hash: BytesN<32>,
}

/// The accountability record: every payment decision, paid or not.
#[contractevent]
pub struct Decision {
    #[topic]
    pub order_id: OrderId,
    #[topic]
    pub verdict: Verdict,
    pub codes: Vec<Code>,
    /// Who submitted the invoice the decision is about.
    pub invoice_by: Address,
    /// SHA-256 of the off-chain receipt for this decision.
    pub receipt_hash: BytesN<32>,
    pub paid_to: Option<Address>,
    pub amount: i128,
    pub at: u64,
    /// Who asked for the decision: the agent, the supplier or the buyer.
    pub asked_by: Address,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub order_id: OrderId,
    pub to: Address,
    pub amount: i128,
    pub by: Address,
}

#[contractevent]
pub struct DateProposed {
    #[topic]
    pub order_id: OrderId,
    pub by: Address,
    pub invoice_by: u64,
}

#[contractevent]
pub struct DateChangedEvent {
    #[topic]
    pub order_id: OrderId,
    pub invoice_by: u64,
}

#[contractevent]
pub struct DateProposalCleared {
    #[topic]
    pub order_id: OrderId,
}

#[contractevent]
pub struct RefereeProposed {
    #[topic]
    pub order_id: OrderId,
    pub by: Address,
    pub referee: Address,
}

#[contractevent]
pub struct RefereeChanged {
    #[topic]
    pub order_id: OrderId,
    pub referee: Address,
}

#[contractevent]
pub struct RefereeProposalCleared {
    #[topic]
    pub order_id: OrderId,
}

#[contractevent]
pub struct Ruled {
    #[topic]
    pub order_id: OrderId,
    pub ruling: Ruling,
    pub by: Address,
}

/// A disputed order the referee never ruled on, returned to its funder by the backstop.
#[contractevent]
pub struct BackstopRefund {
    #[topic]
    pub order_id: OrderId,
    pub by: Address,
}

// ---------- parameters and views ----------

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignerParam {
    pub account: Address,
    pub role: Role,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewOrder {
    /// What the order is for ("Rice, 50 kg bag x10"). Everyone named on the order sees it;
    /// the counters still never see the quantity.
    pub title: String,
    pub supplier: Address,
    pub expected_qty: u64,
    /// The amount to escrow, in the token's smallest unit. It moves from the buyer admin to the contract.
    pub amount: i128,
    pub receiver: Address,
    /// Optional: companies name one, an individual buyer leaves it out.
    pub approver: Option<Address>,
    /// The proposed deadline (unix seconds). The supplier agrees to it by accepting.
    pub invoice_by: u64,
    /// The one listed agent that may submit this order's invoice.
    pub agent: Address,
    /// A neutral referee for delivery disputes, shown to the supplier before it accepts.
    pub referee: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub admin: Address,
    pub pending_admin: Option<Address>,
    pub token: Address,
    pub hold_secs: u64,
    pub next_order_id: OrderId,
}

/// What `execute_payment` would decide right now, without paying or recording anything.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Preview {
    pub verdict: Verdict,
    pub codes: Vec<Code>,
    pub paid: bool,
    pub refunded: bool,
}

// ---------- helpers ----------

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(BUMP_THRESHOLD, BUMP_TO);
}

fn get_p<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey) -> Option<T> {
    let v = env.storage().persistent().get::<DataKey, T>(key);
    if v.is_some() {
        env.storage().persistent().extend_ttl(key, BUMP_THRESHOLD, BUMP_TO);
    }
    v
}

fn set_p<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, val: &T) {
    env.storage().persistent().set(key, val);
    env.storage().persistent().extend_ttl(key, BUMP_THRESHOLD, BUMP_TO);
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn token(env: &Env) -> token::Client<'_> {
    let addr: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    token::Client::new(env, &addr)
}

fn hold_secs(env: &Env) -> u64 {
    env.storage().instance().get(&DataKey::Hold).unwrap()
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn require_admin(env: &Env) -> Address {
    bump_instance(env);
    let a = admin(env);
    a.require_auth();
    a
}

fn is_agent(env: &Env, a: &Address) -> bool {
    get_p::<bool>(env, &DataKey::Agent(a.clone())).unwrap_or(false)
}

fn signer_role(env: &Env, a: &Address) -> Option<Role> {
    get_p::<Role>(env, &DataKey::Signer(a.clone()))
}

fn load_order(env: &Env, id: OrderId) -> Result<Order, Error> {
    get_p::<Order>(env, &DataKey::Order(id)).ok_or(Error::UnknownOrder)
}

/// An order that is neither refunded nor paid.
fn open_order(env: &Env, id: OrderId) -> Result<Order, Error> {
    bump_instance(env);
    let o = load_order(env, id)?;
    if o.refunded || o.paid {
        return Err(Error::OrderClosed);
    }
    Ok(o)
}

fn save_order(env: &Env, id: OrderId, o: &Order) {
    set_p(env, &DataKey::Order(id), o);
}

/// The receiver and the supplier's rep both unsealed the ordered quantity and any approver
/// count agrees, or the referee ruled the goods delivered.
fn delivery_confirmed(o: &Order) -> bool {
    o.ruled_delivered || rules::delivery_confirmed(&o.reveals, o.expected_qty)
}

/// The supplier has a delivery on record that the counts do not confirm: only the referee
/// settles it (or the supplier gives the money back).
fn disputed(o: &Order) -> bool {
    o.rep_sealed && !delivery_confirmed(o)
}

/// Both gate counters have unsealed this round, so the counts themselves are on record.
fn gate_unsealed(o: &Order) -> bool {
    o.reveals.iter().any(|r| r.role == Role::Receiver) && o.reveals.iter().any(|r| r.role == Role::SupplierRep)
}

/// Both gate counters (the buyer's receiver and the supplier's rep) have sealed this round.
fn gate_sealed(o: &Order) -> bool {
    o.commits.iter().any(|c| c.role == Role::Receiver) && o.commits.iter().any(|c| c.role == Role::SupplierRep)
}

/// The supplier approved the submitted invoice, and it is for the full escrowed amount.
fn invoice_approved(o: &Order) -> bool {
    match (o.invoice.get(), o.supplier_approval.get()) {
        (Some(i), Some(a)) => a.invoice_hash == i.invoice_hash && a.amount == i.amount && i.amount == o.amount,
        _ => false,
    }
}

/// Everything the supplier must deliver is done; only the payout hold can still be pending.
fn ready_to_pay(o: &Order) -> bool {
    delivery_confirmed(o) && invoice_approved(o)
}

fn before_deadline(env: &Env, o: &Order) -> Result<(), Error> {
    if now(env) > o.invoice_by {
        return Err(Error::PastDeadline);
    }
    Ok(())
}

/// A date both sides could mean: in the future, and at most a year ahead.
fn good_date(env: &Env, invoice_by: u64) -> Result<(), Error> {
    let t = now(env);
    if invoice_by <= t || invoice_by > t.saturating_add(MAX_DATE_AHEAD_SECS) {
        return Err(Error::BadDate);
    }
    Ok(())
}

/// Counting is open to this role: until the agreed date, and for the approver only until its
/// window after the gate counts closes. After that it can neither seal nor unseal, so it cannot
/// hold up an order that has already become payable. Inside the window it may count late: that
/// is what the window is for, or a receiver and driver who agree could finish before it looks.
fn counting_open(env: &Env, o: &Order, role: Role) -> Result<(), Error> {
    before_deadline(env, o)?;
    match o.gate_counted_at {
        Some(t) if role == Role::Approver && now(env) >= t.saturating_add(hold_secs(env)) => Err(Error::PastDeadline),
        _ => Ok(()),
    }
}

/// The last moment to invoice and approve. A referee "Delivered" ruling already moved
/// invoice_by; a delivery both gate counters confirmed gets a grace week past the date, so the
/// supplier is never left waiting on the buyer's agent until it is too late.
fn invoice_deadline(o: &Order) -> u64 {
    if !o.ruled_delivered && delivery_confirmed(o) {
        o.invoice_by.saturating_add(CONFIRMED_INVOICE_GRACE_SECS)
    } else {
        o.invoice_by
    }
}

fn invoice_window(env: &Env, o: &Order) -> Result<(), Error> {
    if now(env) > invoice_deadline(o) {
        return Err(Error::PastDeadline);
    }
    Ok(())
}

/// The buyer (admin) or the supplier of this order, with its signature. Returns its side.
fn order_party(env: &Env, by: &Address, o: &Order) -> Result<Side, Error> {
    let a = admin(env);
    let side = if *by == a {
        Side::Buyer
    } else if *by == o.supplier {
        Side::Supplier
    } else {
        return Err(Error::NotOrderParty);
    };
    by.require_auth();
    Ok(side)
}

/// The role this account holds on the order. The counters are fixed per order: the buyer's
/// receiver and approver when it is created, the supplier's rep when it is accepted. Removing
/// a signer from the list later does not change an order already under way. Whoever is the
/// buyer admin now never counts, even if it was a counter before the admin was handed over.
fn order_role(env: &Env, o: &Order, signer: &Address) -> Result<Role, Error> {
    if *signer == admin(env) {
        Err(Error::NotOrderSigner)
    } else if *signer == o.receiver {
        Ok(Role::Receiver)
    } else if o.approver.as_ref() == Some(signer) {
        Ok(Role::Approver)
    } else if o.rep.as_ref() == Some(signer) {
        Ok(Role::SupplierRep)
    } else {
        Err(Error::NotOrderSigner)
    }
}

/// Returns the escrow to the account that funded the order, and closes the order.
/// The order is marked refunded before the transfer; if the transfer fails, the whole call fails.
fn close_and_refund(env: &Env, id: OrderId, mut o: Order, by: Address) {
    o.refunded = true;
    save_order(env, id, &o);
    token(env).transfer(&env.current_contract_address(), &o.funder, &o.amount);
    Refunded { order_id: id, to: o.funder.clone(), amount: o.amount, by }.publish(env);
}

fn add_supplier(env: &Env, supplier: &Address) -> Result<(), Error> {
    let key = DataKey::Supplier(supplier.clone());
    if env.storage().persistent().has(&key) {
        return Err(Error::SupplierExists);
    }
    // Only the supplier decides where it is paid: it starts as the supplier's own account,
    // and only the supplier can change it (set_payout, which restarts the hold).
    let at = now(env);
    set_p(env, &key, &Supplier { payout: supplier.clone(), payout_set_at: at });
    SupplierRegistered { supplier: supplier.clone(), payout: supplier.clone(), at }.publish(env);
    Ok(())
}

fn set_signer(env: &Env, account: &Address, role: Role) -> Result<(), Error> {
    if role == Role::SupplierRep {
        return Err(Error::BadOrderSigners);
    }
    set_p(env, &DataKey::Signer(account.clone()), &role);
    SignerSet { account: account.clone(), role }.publish(env);
    Ok(())
}

fn set_agent(env: &Env, account: &Address) {
    set_p(env, &DataKey::Agent(account.clone()), &true);
    AgentSet { account: account.clone() }.publish(env);
}

/// The facts the rules look at, for a given invoice.
fn facts_for<'a>(env: &Env, o: &'a Order, invoice: Option<&Invoice>, payout_set_at: u64) -> Facts<'a> {
    Facts {
        expected_qty: o.expected_qty,
        order_amount: o.amount,
        invoice_amount: invoice.map(|i| i.amount),
        supplier_approved: match invoice {
            Some(i) => {
                o.supplier_approval.get() == Some(Approval { invoice_hash: i.invoice_hash.clone(), amount: i.amount })
            }
            None => false,
        },
        reveals: &o.reveals,
        ruled_delivered: o.ruled_delivered,
        approver_named: o.approver.is_some(),
        gate_counted_at: o.gate_counted_at,
        payout_set_at,
        now: now(env),
        hold_secs: hold_secs(env),
    }
}

#[contract]
pub struct Escrow;

#[contractimpl]
impl Escrow {
    // ---------- set up ----------

    /// One escrow per buying company. `token` is the asset the escrow holds (USDC on Stellar).
    pub fn __constructor(env: Env, admin: Address, token: Address, hold_secs: u64) -> Result<(), Error> {
        if !(MIN_HOLD_SECS..=MAX_HOLD_SECS).contains(&hold_secs) {
            return Err(Error::BadHold);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Hold, &hold_secs);
        s.set(&DataKey::NextId, &1u64);
        bump_instance(&env);
        Ok(())
    }

    /// Lists signers, agents and suppliers in one transaction. Running it again leaves an
    /// existing supplier (and its hold) untouched.
    pub fn setup(
        env: Env,
        signers: Vec<SignerParam>,
        agents: Vec<Address>,
        suppliers: Vec<Address>,
    ) -> Result<(), Error> {
        require_admin(&env);
        for s in signers.iter() {
            set_signer(&env, &s.account, s.role)?;
        }
        for a in agents.iter() {
            set_agent(&env, &a);
        }
        for s in suppliers.iter() {
            if env.storage().persistent().has(&DataKey::Supplier(s.clone())) {
                continue;
            }
            add_supplier(&env, &s)?;
        }
        Ok(())
    }

    pub fn add_signer(env: Env, account: Address, role: Role) -> Result<(), Error> {
        require_admin(&env);
        set_signer(&env, &account, role)
    }

    pub fn remove_signer(env: Env, account: Address) {
        require_admin(&env);
        env.storage().persistent().remove(&DataKey::Signer(account.clone()));
        SignerRemoved { account }.publish(&env);
    }

    /// Lists an agent the buyer trusts to submit invoices and ask for payment.
    pub fn add_agent(env: Env, account: Address) {
        require_admin(&env);
        set_agent(&env, &account);
    }

    /// From now on the agent can no longer submit invoices or ask for payment, even on open
    /// orders. The supplier can still invoice itself and take over an invoice it approved.
    pub fn remove_agent(env: Env, account: Address) {
        require_admin(&env);
        env.storage().persistent().remove(&DataKey::Agent(account.clone()));
        AgentRemoved { account }.publish(&env);
    }

    /// Step 1 of handing over the buyer admin: propose the new account. Proposing the current
    /// admin cancels a pending proposal.
    pub fn propose_admin(env: Env, account: Address) {
        let a = require_admin(&env);
        if account == a {
            env.storage().instance().remove(&DataKey::PendingAdmin);
        } else {
            env.storage().instance().set(&DataKey::PendingAdmin, &account);
        }
        AdminProposed { account }.publish(&env);
    }

    /// Step 2: the proposed account accepts, with its own signature, and becomes the admin.
    pub fn accept_admin(env: Env, account: Address) -> Result<(), Error> {
        bump_instance(&env);
        let pending: Option<Address> = env.storage().instance().get(&DataKey::PendingAdmin);
        if pending.as_ref() != Some(&account) {
            return Err(Error::NotPendingAdmin);
        }
        account.require_auth();
        let from = admin(&env);
        env.storage().instance().set(&DataKey::Admin, &account);
        env.storage().instance().remove(&DataKey::PendingAdmin);
        AdminChanged { from, to: account }.publish(&env);
        Ok(())
    }

    /// Registers a supplier, paid to its own account. After this, only the supplier itself can
    /// change where it is paid.
    pub fn register_supplier(env: Env, supplier: Address) -> Result<(), Error> {
        require_admin(&env);
        add_supplier(&env, &supplier)
    }

    // ---------- orders ----------

    /// The buyer admin creates an order and escrows its amount in the same transaction.
    /// Returns the new order's id.
    pub fn create_order(env: Env, p: NewOrder) -> Result<OrderId, Error> {
        let admin = require_admin(&env);
        if p.title.is_empty() || p.title.len() > MAX_TITLE_BYTES {
            return Err(Error::BadTitle);
        }
        if p.amount <= 0 {
            return Err(Error::ZeroAmount);
        }
        if p.expected_qty == 0 {
            return Err(Error::ZeroQuantity);
        }
        if get_p::<Supplier>(&env, &DataKey::Supplier(p.supplier.clone())).is_none() {
            return Err(Error::UnknownSupplier);
        }
        if signer_role(&env, &p.receiver) != Some(Role::Receiver) {
            return Err(Error::BadOrderSigners);
        }
        // The agent submits the invoice and the supplier approves it: never the same account.
        if p.supplier == p.agent {
            return Err(Error::AgentIsSupplier);
        }
        // The buyer admin is never the supplier, nor one of its own counters.
        if p.supplier == admin {
            return Err(Error::BuyerIsSupplier);
        }
        if p.receiver == admin || p.approver.as_ref() == Some(&admin) {
            return Err(Error::BadOrderSigners);
        }
        // The buyer's counters are neither the supplier nor the agent.
        if p.receiver == p.supplier || p.receiver == p.agent {
            return Err(Error::BadOrderSigners);
        }
        if let Some(a) = &p.approver {
            if *a == p.receiver || *a == p.supplier || *a == p.agent || signer_role(&env, a) != Some(Role::Approver) {
                return Err(Error::BadOrderSigners);
            }
        }
        if !is_agent(&env, &p.agent) {
            return Err(Error::NotAgent);
        }
        let r = &p.referee;
        if *r == admin || *r == p.supplier || *r == p.receiver || *r == p.agent || p.approver.as_ref() == Some(r) {
            return Err(Error::BadReferee);
        }
        good_date(&env, p.invoice_by)?;
        let id: OrderId = env.storage().instance().get(&DataKey::NextId).unwrap();
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        let o = Order {
            title: p.title.clone(),
            supplier: p.supplier.clone(),
            receiver: p.receiver.clone(),
            approver: p.approver.clone(),
            expected_qty: p.expected_qty,
            amount: p.amount,
            commits: Vec::new(&env),
            reveals: Vec::new(&env),
            invoice: InvoiceSlot::None,
            supplier_approval: ApprovalSlot::None,
            paid: false,
            refunded: false,
            invoice_by: p.invoice_by,
            accepted: false,
            date_proposal: DateProposalSlot::None,
            recounts: 0,
            agent: p.agent.clone(),
            referee: p.referee.clone(),
            rep: None,
            funder: admin.clone(),
            ruled_delivered: false,
            rep_sealed: false,
            gate_counted_at: None,
            referee_proposal: RefereeProposalSlot::None,
        };
        save_order(&env, id, &o);
        // The money moves from the buyer into the escrow in the same transaction.
        token(&env).transfer(&admin, env.current_contract_address(), &p.amount);
        OrderCreated {
            order_id: id,
            title: p.title,
            supplier: p.supplier,
            expected_qty: p.expected_qty,
            amount: p.amount,
            invoice_by: p.invoice_by,
            agent: p.agent,
            referee: p.referee,
        }
        .publish(&env);
        Ok(id)
    }

    /// The buyer takes the escrow back. Allowed while the supplier has not accepted the order,
    /// or after the invoice deadline if the order was not ready to pay and its delivery is not
    /// in dispute. Once the supplier's rep has sealed a count that the counts do not confirm,
    /// only the referee can send the money back.
    pub fn refund(env: Env, order_id: OrderId) -> Result<(), Error> {
        let admin = require_admin(&env);
        let o = open_order(&env, order_id)?;
        let expired = now(&env) > invoice_deadline(&o) && !ready_to_pay(&o) && !disputed(&o);
        if o.accepted && !expired {
            return Err(Error::RefundLocked);
        }
        close_and_refund(&env, order_id, o, admin);
        Ok(())
    }

    /// The supplier gives the escrow back to the buyer, for example when it cancels.
    pub fn release_to_buyer(env: Env, supplier: Address, order_id: OrderId) -> Result<(), Error> {
        let o = open_order(&env, order_id)?;
        if o.supplier != supplier {
            return Err(Error::NotSupplier);
        }
        supplier.require_auth();
        close_and_refund(&env, order_id, o, supplier);
        Ok(())
    }

    /// The supplier accepts the order at this exact date and with this exact referee, the two
    /// things the buyer can still change alone, so neither can be swapped under its signature.
    /// It names its delivery rep, who counts at the gate. This is the PO acknowledgment.
    pub fn accept_order(
        env: Env,
        supplier: Address,
        order_id: OrderId,
        invoice_by: u64,
        referee: Address,
        rep: Address,
    ) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        if o.supplier != supplier {
            return Err(Error::NotSupplier);
        }
        supplier.require_auth();
        if o.accepted {
            return Err(Error::AlreadyAccepted);
        }
        if invoice_by != o.invoice_by {
            return Err(Error::DateChanged);
        }
        if referee != o.referee {
            return Err(Error::RefereeNotAgreed);
        }
        before_deadline(&env, &o)?;
        let admin = admin(&env);
        if rep == admin || rep == o.receiver || rep == o.referee || rep == o.agent || o.approver.as_ref() == Some(&rep)
        {
            return Err(Error::BadRep);
        }
        o.accepted = true;
        o.date_proposal = DateProposalSlot::None;
        o.rep = Some(rep.clone());
        save_order(&env, order_id, &o);
        OrderAccepted { order_id, invoice_by, rep }.publish(&env);
        Ok(())
    }

    /// Changes the agreed date. Before the supplier accepts, the buyer sets it alone. After
    /// that, one side proposes and the change applies only when the other side proposes the
    /// same date. Proposing the current date withdraws your own pending proposal.
    pub fn change_date(env: Env, by: Address, order_id: OrderId, invoice_by: u64) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        let side = order_party(&env, &by, &o)?;
        let t = now(&env);
        if invoice_by == o.invoice_by {
            if matches!(o.date_proposal.get(), Some(d) if d.by == side) {
                o.date_proposal = DateProposalSlot::None;
                save_order(&env, order_id, &o);
                DateProposalCleared { order_id }.publish(&env);
            }
            return Ok(());
        }
        good_date(&env, invoice_by)?;
        let other_agreed =
            matches!(o.date_proposal.get(), Some(d) if d.by != side && d.invoice_by == invoice_by && t <= d.expires);
        let buyer_alone = !o.accepted && side == Side::Buyer;
        if other_agreed || buyer_alone {
            o.invoice_by = invoice_by;
            o.date_proposal = DateProposalSlot::None;
            save_order(&env, order_id, &o);
            DateChangedEvent { order_id, invoice_by }.publish(&env);
        } else {
            o.date_proposal = DateProposalSlot::Some(DateProposal {
                by: side,
                invoice_by,
                expires: t.saturating_add(PROPOSAL_TTL_SECS),
            });
            save_order(&env, order_id, &o);
            DateProposed { order_id, by, invoice_by }.publish(&env);
        }
        Ok(())
    }

    /// Either side proposes a new referee; it changes once the other side proposes the same
    /// account (before the supplier accepts, the buyer alone may change it). A silent referee
    /// can therefore be replaced, but never by one side alone once the supplier has accepted.
    pub fn change_referee(env: Env, by: Address, order_id: OrderId, referee: Address) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        let side = order_party(&env, &by, &o)?;
        if referee == o.referee {
            if matches!(o.referee_proposal.get(), Some(r) if r.by == side) {
                o.referee_proposal = RefereeProposalSlot::None;
                save_order(&env, order_id, &o);
                RefereeProposalCleared { order_id }.publish(&env);
            }
            return Ok(());
        }
        let admin = admin(&env);
        if referee == admin
            || referee == o.supplier
            || referee == o.receiver
            || referee == o.agent
            || o.approver.as_ref() == Some(&referee)
            || o.rep.as_ref() == Some(&referee)
        {
            return Err(Error::BadReferee);
        }
        let t = now(&env);
        let other_agreed =
            matches!(o.referee_proposal.get(), Some(r) if r.by != side && r.referee == referee && t <= r.expires);
        let buyer_alone = !o.accepted && side == Side::Buyer;
        if other_agreed || buyer_alone {
            o.referee = referee.clone();
            o.referee_proposal = RefereeProposalSlot::None;
            save_order(&env, order_id, &o);
            RefereeChanged { order_id, referee }.publish(&env);
        } else {
            o.referee_proposal = RefereeProposalSlot::Some(RefereeProposal {
                by: side,
                referee: referee.clone(),
                expires: t.saturating_add(PROPOSAL_TTL_SECS),
            });
            save_order(&env, order_id, &o);
            RefereeProposed { order_id, by, referee }.publish(&env);
        }
        Ok(())
    }

    /// The buyer or the supplier asks everyone to count again, once both gate counts are
    /// sealed and the delivery is not confirmed: an honest miscount, the rest delivered, or a
    /// lost seal key. At most MAX_RECOUNTS times; every earlier count stays in the event history.
    pub fn recount(env: Env, by: Address, order_id: OrderId) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        order_party(&env, &by, &o)?;
        before_deadline(&env, &o)?;
        if !gate_sealed(&o) || delivery_confirmed(&o) {
            return Err(Error::RecountNotNeeded);
        }
        if o.recounts >= MAX_RECOUNTS {
            return Err(Error::NoRecountsLeft);
        }
        o.recounts += 1;
        o.commits = Vec::new(&env);
        o.reveals = Vec::new(&env);
        o.gate_counted_at = None;
        save_order(&env, order_id, &o);
        RecountStarted { order_id, recount: o.recounts, by }.publish(&env);
        Ok(())
    }

    /// The order's referee settles a disputed delivery: the supplier's rep sealed a count, but
    /// the counts do not confirm the delivery (they differ, or the receiver never
    /// counted). Delivered: the delivery counts as confirmed, and the supplier
    /// gets at least a week to invoice. Refund: the money goes back to whoever funded the order.
    pub fn rule(env: Env, referee: Address, order_id: OrderId, ruling: Ruling) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        // The buyer never judges its own dispute, even if the admin was handed to the referee.
        if o.referee != referee || referee == admin(&env) {
            return Err(Error::NotReferee);
        }
        referee.require_auth();
        if !disputed(&o) {
            return Err(Error::NoDispute);
        }
        // The referee rules on evidence: both counts unsealed (and, being disputed, they don't
        // confirm the delivery), or the agreed date passed with a count missing or still sealed.
        // The second case keeps a counter who never turns up or never unseals from deciding.
        if !gate_unsealed(&o) && now(&env) <= o.invoice_by {
            return Err(Error::CountsStillSealed);
        }
        Ruled { order_id, ruling, by: referee.clone() }.publish(&env);
        match ruling {
            Ruling::Delivered => {
                // The later of the agreed date and the ruling plus a week: a ruling that lands
                // near or after the date cannot be undone by a refund, and an early ruling does
                // not extend the date.
                let floor = now(&env).saturating_add(RULED_INVOICE_GRACE_SECS);
                let new_by = if o.invoice_by < floor { floor } else { o.invoice_by };
                let moved = new_by != o.invoice_by;
                o.ruled_delivered = true;
                o.invoice_by = new_by;
                o.date_proposal = DateProposalSlot::None;
                save_order(&env, order_id, &o);
                if moved {
                    DateChangedEvent { order_id, invoice_by: new_by }.publish(&env);
                }
            }
            Ruling::Refund => close_and_refund(&env, order_id, o, referee),
        }
        Ok(())
    }

    /// The long backstop: a disputed order nobody settled can be returned to its funder by the
    /// buyer or the supplier once BACKSTOP_SECS have passed since the invoice deadline.
    pub fn backstop_refund(env: Env, by: Address, order_id: OrderId) -> Result<(), Error> {
        let o = open_order(&env, order_id)?;
        order_party(&env, &by, &o)?;
        if !disputed(&o) {
            return Err(Error::NoDispute);
        }
        if now(&env) <= invoice_deadline(&o).saturating_add(BACKSTOP_SECS) {
            return Err(Error::BackstopNotYet);
        }
        BackstopRefund { order_id, by: by.clone() }.publish(&env);
        close_and_refund(&env, order_id, o, by);
        Ok(())
    }

    // ---------- supplier ----------

    /// The supplier changes its own payout account. The hold restarts, so a hijacked supplier
    /// account cannot redirect a payment that is due now.
    pub fn set_payout(env: Env, supplier: Address, payout: Address) -> Result<(), Error> {
        bump_instance(&env);
        let key = DataKey::Supplier(supplier.clone());
        if get_p::<Supplier>(&env, &key).is_none() {
            return Err(Error::NotSupplier);
        }
        supplier.require_auth();
        if payout == env.current_contract_address() {
            return Err(Error::BadPayout);
        }
        let at = now(&env);
        set_p(&env, &key, &Supplier { payout: payout.clone(), payout_set_at: at });
        PayoutChanged { supplier, payout, at }.publish(&env);
        Ok(())
    }

    // ---------- counters: blind counts ----------

    /// A counter seals its count: the SHA-256 of `rules::commit_preimage`. A counter may
    /// replace its own seal (for example after losing its key) until anyone has unsealed in
    /// this round; after that a seal is final.
    pub fn commit_count(env: Env, signer: Address, order_id: OrderId, hash: BytesN<32>) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        let role = order_role(&env, &o, &signer)?;
        counting_open(&env, &o, role)?;
        signer.require_auth();
        let resealing = o.commits.iter().any(|c| c.signer == signer);
        if resealing && !o.reveals.is_empty() {
            return Err(Error::AlreadyCommitted);
        }
        let mut kept = Vec::new(&env);
        for c in o.commits.iter() {
            if c.signer != signer {
                kept.push_back(c);
            }
        }
        kept.push_back(Commit { signer: signer.clone(), role, hash });
        o.commits = kept;
        if role == Role::SupplierRep {
            o.rep_sealed = true;
        }
        save_order(&env, order_id, &o);
        CountCommitted { order_id, signer, role }.publish(&env);
        Ok(())
    }

    /// A counter unseals its count. Nobody unseals until both gate counters have sealed.
    pub fn reveal_count(env: Env, signer: Address, order_id: OrderId, qty: u64, salt: BytesN<32>) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        let role = order_role(&env, &o, &signer)?;
        counting_open(&env, &o, role)?;
        signer.require_auth();
        let commit = o.commits.iter().find(|c| c.signer == signer).ok_or(Error::NotCommitted)?;
        if o.reveals.iter().any(|r| r.signer == signer) {
            return Err(Error::AlreadyRevealed);
        }
        if !gate_sealed(&o) {
            return Err(Error::WaitingForSecondRole);
        }
        if rules::commit_hash(&env, order_id, o.recounts, &signer, qty, &salt) != commit.hash {
            return Err(Error::RevealDoesNotMatchCommit);
        }
        o.reveals.push_back(RevealedCount { signer: signer.clone(), role, qty });
        let both =
            o.reveals.iter().any(|r| r.role == Role::Receiver) && o.reveals.iter().any(|r| r.role == Role::SupplierRep);
        if both && o.gate_counted_at.is_none() {
            o.gate_counted_at = Some(now(&env));
        }
        save_order(&env, order_id, &o);
        CountRevealed { order_id, signer, role, qty }.publish(&env);
        Ok(())
    }

    // ---------- invoices ----------

    /// The order's agent submits the invoice: only its fingerprint and amount go on-chain.
    pub fn submit_invoice(
        env: Env,
        agent: Address,
        order_id: OrderId,
        invoice_hash: BytesN<32>,
        amount: i128,
    ) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        if !is_agent(&env, &agent) {
            return Err(Error::NotAgent);
        }
        if o.agent != agent {
            return Err(Error::NotOrderAgent);
        }
        agent.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if !o.accepted {
            return Err(Error::OrderNotAccepted);
        }
        if o.invoice.get().is_some() {
            return Err(Error::InvoiceExists);
        }
        invoice_window(&env, &o)?;
        o.invoice =
            InvoiceSlot::Some(Invoice { submitted_by: agent.clone(), invoice_hash: invoice_hash.clone(), amount });
        save_order(&env, order_id, &o);
        InvoiceSubmitted { order_id, agent, invoice_hash, amount }.publish(&env);
        Ok(())
    }

    /// The supplier approves, from its own account, the exact invoice (by hash) and the amount
    /// it agrees to be paid. Without this, an agent cannot get an invented invoice paid, and a
    /// buyer cannot pay less than the supplier approved.
    pub fn approve_invoice(
        env: Env,
        supplier: Address,
        order_id: OrderId,
        invoice_hash: BytesN<32>,
        amount: i128,
    ) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        if o.supplier != supplier {
            return Err(Error::NotSupplier);
        }
        supplier.require_auth();
        if !o.accepted {
            return Err(Error::OrderNotAccepted);
        }
        invoice_window(&env, &o)?;
        o.supplier_approval = ApprovalSlot::Some(Approval { invoice_hash: invoice_hash.clone(), amount });
        save_order(&env, order_id, &o);
        InvoiceApproved { order_id, supplier, invoice_hash, amount }.publish(&env);
        Ok(())
    }

    /// The buyer or the supplier clears a wrong invoice, so the right one can be submitted.
    /// The buyer cannot throw out an invoice the supplier approved for the full amount.
    pub fn reject_invoice(env: Env, by: Address, order_id: OrderId) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        let side = order_party(&env, &by, &o)?;
        if side == Side::Buyer && invoice_approved(&o) {
            return Err(Error::InvoiceApprovedBySupplier);
        }
        let inv = o.invoice.get().ok_or(Error::NoInvoice)?;
        o.invoice = InvoiceSlot::None;
        o.supplier_approval = ApprovalSlot::None;
        save_order(&env, order_id, &o);
        InvoiceRejected { order_id, by, invoice_hash: inv.invoice_hash }.publish(&env);
        Ok(())
    }

    /// Fallback when the buyer's agent does not invoice: the supplier invoices its own
    /// confirmed delivery, for the full escrowed amount, which also counts as its approval. It
    /// replaces any invoice the supplier has not approved, in one step, so an agent cannot
    /// block it with a wrong-amount or junk invoice.
    pub fn supplier_invoice(
        env: Env,
        supplier: Address,
        order_id: OrderId,
        invoice_hash: BytesN<32>,
        amount: i128,
    ) -> Result<(), Error> {
        let mut o = open_order(&env, order_id)?;
        if o.supplier != supplier {
            return Err(Error::NotSupplier);
        }
        supplier.require_auth();
        if !o.accepted {
            return Err(Error::OrderNotAccepted);
        }
        if !delivery_confirmed(&o) {
            return Err(Error::DeliveryNotConfirmed);
        }
        if invoice_approved(&o) {
            return Err(Error::InvoiceExists);
        }
        if amount != o.amount {
            return Err(Error::NotFullAmount);
        }
        invoice_window(&env, &o)?;
        if let Some(old) = o.invoice.get() {
            InvoiceRejected { order_id, by: supplier.clone(), invoice_hash: old.invoice_hash.clone() }.publish(&env);
        }
        o.invoice =
            InvoiceSlot::Some(Invoice { submitted_by: supplier.clone(), invoice_hash: invoice_hash.clone(), amount });
        o.supplier_approval = ApprovalSlot::Some(Approval { invoice_hash: invoice_hash.clone(), amount });
        save_order(&env, order_id, &o);
        SupplierInvoiced { order_id, supplier: supplier.clone(), invoice_hash: invoice_hash.clone(), amount }
            .publish(&env);
        InvoiceApproved { order_id, supplier, invoice_hash, amount }.publish(&env);
        Ok(())
    }

    // ---------- payment ----------

    /// Runs every rule. Pays the supplier's payout account only on CLEARED. HELD pays nothing
    /// but still succeeds, so the decision is recorded on-chain. The order's agent, the
    /// supplier or the buyer can ask; the rules are the same whoever asks.
    pub fn execute_payment(
        env: Env,
        caller: Address,
        order_id: OrderId,
        receipt_hash: BytesN<32>,
    ) -> Result<Verdict, Error> {
        let mut o = open_order(&env, order_id)?;
        let mut invoice = o.invoice.get().ok_or(Error::NoInvoice)?;
        let admin = admin(&env);
        let agent_invoice = invoice.submitted_by != o.supplier;
        if !(caller == invoice.submitted_by || caller == o.supplier || caller == admin) {
            return Err(Error::NotAgent);
        }
        caller.require_auth();
        if agent_invoice && !is_agent(&env, &invoice.submitted_by) {
            // The agent is no longer listed. Its invoice is never paid as the agent's. The
            // supplier, and only the supplier, may take over an invoice it already approved as
            // its own; the record shows the takeover. Without this, a buyer could remove its
            // agent after the supplier approved and lock the money.
            let approved = o.supplier_approval.get()
                == Some(Approval { invoice_hash: invoice.invoice_hash.clone(), amount: invoice.amount });
            if !(caller == o.supplier && approved) {
                return Err(Error::AgentNotListed);
            }
            InvoiceTakenOver {
                order_id,
                supplier: o.supplier.clone(),
                agent: invoice.submitted_by.clone(),
                invoice_hash: invoice.invoice_hash.clone(),
            }
            .publish(&env);
            invoice = Invoice {
                submitted_by: o.supplier.clone(),
                invoice_hash: invoice.invoice_hash,
                amount: invoice.amount,
            };
            o.invoice = InvoiceSlot::Some(invoice.clone());
            save_order(&env, order_id, &o);
        }
        let supplier: Supplier = get_p(&env, &DataKey::Supplier(o.supplier.clone())).ok_or(Error::UnknownSupplier)?;
        let (verdict, codes) = rules::decide(&env, &facts_for(&env, &o, Some(&invoice), supplier.payout_set_at));
        let mut paid_to = None;
        if verdict == Verdict::Cleared {
            // Marked paid before the transfer, so the order can never be paid twice. If the
            // transfer fails, the whole call fails and nothing changes.
            o.paid = true;
            save_order(&env, order_id, &o);
            token(&env).transfer(&env.current_contract_address(), &supplier.payout, &o.amount);
            paid_to = Some(supplier.payout.clone());
        }
        Decision {
            order_id,
            verdict,
            codes,
            invoice_by: invoice.submitted_by,
            receipt_hash,
            paid_to,
            amount: o.amount,
            at: now(&env),
            asked_by: caller,
        }
        .publish(&env);
        Ok(verdict)
    }

    // ---------- views ----------

    /// What `execute_payment` would decide right now, without paying or recording anything.
    /// This is what the paid pre-clear service sells to other agents.
    pub fn preview_payment(env: Env, order_id: OrderId) -> Result<Preview, Error> {
        let o = load_order(&env, order_id)?;
        let supplier: Supplier = get_p(&env, &DataKey::Supplier(o.supplier.clone())).ok_or(Error::UnknownSupplier)?;
        let invoice = o.invoice.get();
        let (verdict, codes) = rules::decide(&env, &facts_for(&env, &o, invoice.as_ref(), supplier.payout_set_at));
        Ok(Preview { verdict, codes, paid: o.paid, refunded: o.refunded })
    }

    pub fn get_order(env: Env, order_id: OrderId) -> Result<Order, Error> {
        load_order(&env, order_id)
    }

    pub fn get_supplier(env: Env, supplier: Address) -> Result<Supplier, Error> {
        get_p(&env, &DataKey::Supplier(supplier)).ok_or(Error::UnknownSupplier)
    }

    pub fn get_signer(env: Env, account: Address) -> Option<Role> {
        signer_role(&env, &account)
    }

    pub fn is_agent(env: Env, account: Address) -> bool {
        is_agent(&env, &account)
    }

    pub fn config(env: Env) -> Config {
        let s = env.storage().instance();
        Config {
            admin: s.get(&DataKey::Admin).unwrap(),
            pending_admin: s.get(&DataKey::PendingAdmin),
            token: s.get(&DataKey::Token).unwrap(),
            hold_secs: s.get(&DataKey::Hold).unwrap(),
            next_order_id: s.get(&DataKey::NextId).unwrap(),
        }
    }
}

#[cfg(test)]
mod test;

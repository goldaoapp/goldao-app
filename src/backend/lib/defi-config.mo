// Constants of the DeFi desk. This file has no imports so a test build can replace it whole.
module {
  public let E8S : Nat = 100_000_000;
  public let DAY_NS : Int = 86_400_000_000_000;

  // Ledgers. The symbol is checked by defiAdminVerifyLedgers before the desk opens.
  public let GOLDAO_LEDGER : Text = "tyyy3-4aaaa-aaaaq-aab7a-cai";
  public let ICP_LEDGER : Text = "ryjl3-tyaaa-aaaaa-aaaba-cai";
  public let GOLDAO_SYMBOL : Text = "GOLDAO";
  public let ICP_SYMBOL : Text = "ICP";

  // Ledger fees in e8s. They are constants on purpose: the fee of a leg in progress must never
  // change. A BadFee answer pauses the desk (see defiAdminSetPaused).
  public let GOLDAO_FEE : Nat = 1_000_000_000;
  public let ICP_FEE : Nat = 10_000;

  // Amount limits of one offer, per asset, in e8s. Both limits apply to the same offer. There is no
  // practical maximum: a maker can only offer what the wallet holds.
  public let NO_LIMIT : Nat = 100_000_000_000_000_000_000;
  // The minimum is 100 times the ledger fee, so fees stay a small part of an offer.
  public let GOLDAO_MIN : Nat = 100_000_000_000;
  public let GOLDAO_MAX : Nat = NO_LIMIT;
  public let ICP_MIN : Nat = 100_000_000;
  public let ICP_MAX : Nat = NO_LIMIT;

  // Swap fee of a completed trade, in basis points of the amount sold. It is taken from what the taker
  // receives and sent to the treasury. Cancelled and expired offers never pay it. When it is not
  // larger than the ledger fee it is not charged, so the escrow always ends at zero.
  public let SWAP_FEE_BPS : Nat = 50;
  public let TREASURY : Text = "mkbc4-kaq3u-voc2z-j7yut-xgc3h-2gcgd-hfuzl-ss6uo-4q5q7-egfp4-qqe";

  public let MAX_ACTIVE_OFFERS : Nat = 500;
  public let MAX_ACTIVE_PER_PRINCIPAL : Nat = 10;
  public let MAX_RECORDS : Nat = 1_000;
  public let MAX_TRADES : Nat = 1_000;
  public let MAX_EVENTS : Nat = 200;
  public let MAX_LOG : Nat = 1_000;
  public let PAGE_SIZE : Nat = 20;

  // A part is never smaller than the offer divided by this, so one offer makes a bounded history.
  public let MAX_PARTS : Nat = 100;
  // Part numbers without payment remembered per offer.
  public let MAX_UNPAID : Nat = 20;

  // Offer lifetime: from one hour to one year. Every offer expires.
  public let MIN_EXPIRY_NS : Int = 3_600_000_000_000;
  public let MAX_EXPIRY_NS : Int = 31_536_000_000_000_000;

  // A retry with the same timestamp is safe for a little less than the ledger window of 24 hours.
  public let RETRY_WINDOW_NS : Nat64 = 72_000_000_000_000;
  // An in-memory lock is ignored after this time. It matches the retry window, so a first attempt
  // still waiting for its answer can never run next to a retry of the same leg.
  public let LOCK_STALE_NS : Int = 72_000_000_000_000;
  // An unanswered payment can be reopened by the admin only after this long, when no old call can
  // still reach the ledger.
  public let REOPEN_AFTER_NS : Nat64 = 90_000_000_000_000;
  // A taker authorization must stay valid for at least this long to be accepted.
  public let ALLOWANCE_MARGIN_NS : Nat = 300_000_000_000;

  // Creating and accepting offers work only on this canister. Any other deployment is read only.
  public let PRODUCTION_CANISTER : Text = "epksw-wiaaa-aaaad-agwna-cai";
  public let ENFORCE_CANISTER : Bool = true;
};

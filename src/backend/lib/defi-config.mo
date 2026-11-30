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

  // Amount limits of one offer, per asset, in e8s. Both limits apply to the same offer.
  public let GOLDAO_MIN : Nat = 5_000_000_000;
  public let GOLDAO_MAX : Nat = 500_000_000_000;
  public let ICP_MIN : Nat = 10_000_000;
  public let ICP_MAX : Nat = 1_000_000_000;

  // Safety caps of the first version. Escrow caps are per asset, in e8s.
  public let ESCROW_CAP_GOLDAO : Nat = 5_000_000_000_000;
  public let ESCROW_CAP_ICP : Nat = 10_000_000_000;
  public let MAX_ACTIVE_OFFERS : Nat = 100;
  public let MAX_ACTIVE_PER_PRINCIPAL : Nat = 5;
  public let MAX_RECORDS : Nat = 1_000;
  public let MAX_TRADES : Nat = 200;
  public let MAX_EVENTS : Nat = 200;
  public let MAX_LOG : Nat = 500;
  public let PAGE_SIZE : Nat = 20;

  // After an accept fails, the offer cannot be accepted again for this long. It gives the maker
  // time to cancel, and it limits how often one offer can be hit with failing accepts.
  public let ACCEPT_COOLDOWN_NS : Int = 600_000_000_000;

  // Offer lifetime.
  public let MIN_EXPIRY_NS : Int = 3_600_000_000_000;
  public let MAX_EXPIRY_NS : Int = 7_776_000_000_000_000;

  // A retry with the same timestamp is safe for a little less than the ledger window of 24 hours.
  public let RETRY_WINDOW_NS : Nat64 = 72_000_000_000_000;
  // An in-memory lock is ignored after this time.
  public let LOCK_STALE_NS : Int = 600_000_000_000;
  // A pending payment older than this can be resolved by the admin before the retry window ends.
  public let EARLY_RESOLVE_NS : Int = 600_000_000_000;

  // Creating and accepting offers work only on this canister. Any other deployment is read only.
  public let PRODUCTION_CANISTER : Text = "epksw-wiaaa-aaaad-agwna-cai";
  public let ENFORCE_CANISTER : Bool = true;
};

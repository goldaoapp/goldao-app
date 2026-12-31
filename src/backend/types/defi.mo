import Map "mo:core/Map";

module {
  public type Asset = { #goldao; #icp };

  // What the maker sells. The other asset is what the maker asks for.
  public type Side = { #sellGoldao; #sellIcp };

  // The four ledger calls of an offer.
  public type Leg = { #deposit; #ask; #payout; #refund };

  // One part of an offer while it is being bought. Fixed when the offer is locked, so every retry
  // sends the same amounts and ledger fees. `n` is 0 only for a payment that was in progress before
  // parts existed. `askFee` is the ledger fee of the payment to the maker and `sellFee` the one of
  // the release to the taker.
  public type Part = { n : Nat; sell : Nat; ask : Nat; swap : Nat; askFee : Nat; sellFee : Nat };

  // The status carries its own data, so a state without its data cannot exist.
  // A stamp is the created_at_time of the leg in progress. It is fixed before the first attempt
  // and reused by every retry, so the ledger recognizes a repeated call.
  public type Status = {
    #Creating : { stamp : Nat64 };
    #Open;
    #Locked : { taker : Principal; at : Int; stamp : Nat64; part : Part };
    #Paid : { taker : Principal; askBlock : Nat; payoutStamp : Nat64; part : Part };
    #Refunding : { stamp : Nat64 };
    #Completed : { taker : Principal; askBlock : Nat; payoutBlock : Nat; at : Int };
    #Cancelled : { at : Int; refundBlock : Nat };
    #NeedsReview : { leg : Leg; taker : ?Principal; askBlock : ?Nat; stamp : Nat64; part : ?Part };
  };

  public type Offer = {
    id : Nat;
    maker : Principal;
    side : Side;
    sellAmount : Nat;
    askAmount : Nat;
    createdAt : Int;
    expiresAt : Int;
    var status : Status;
    // No longer used. Kept so the stable state stays compatible.
    var acceptAfter : Int;
    // Amount of sellAmount already delivered to buyers.
    var filled : Nat;
    // Last part number used. A number is never used again.
    var fills : Nat;
    // Swap fee held in the escrow and not sent yet.
    var swapHeld : Nat;
    // Last part numbers that ended without payment.
    var unpaid : [Nat];
  };

  public type Trade = {
    offerId : Nat;
    at : Int;
    side : Side;
    goldao : Nat;
    icp : Nat;
    askBlock : Nat;
    payoutBlock : Nat;
    n : Nat;
    // Not known for some trades made before parts existed.
    taker : ?Principal;
  };

  // A trade as the public sees it.
  public type TradeView = {
    offerId : Nat;
    at : Int;
    side : Side;
    goldao : Nat;
    icp : Nat;
    askBlock : Nat;
    payoutBlock : Nat;
    n : Nat;
  };

  public type FillStatus = { #pending; #completed; #notPaid; #unknown };

  public type Accepted = { n : Nat; status : StatusView };

  public type PauseReason = { #none; #admin; #badFee };

  public type EventLevel = { #info; #warning; #critical };

  public type Event = {
    at : Int;
    offerId : Nat;
    level : EventLevel;
    code : Text;
    text : Text;
  };

  // One line per operation, with the principal that did it.
  public type LogEntry = {
    at : Int;
    offerId : Nat;
    by : Principal;
    code : Text;
    text : Text;
  };

  public type DefiState = {
    var nextId : Nat;
    var pause : PauseReason;
    var ledgersChecked : Bool;
    offers : Map.Map<Nat, Offer>;
    var trades : [Trade];
    var events : [Event];
    var log : [LogEntry];
  };

  // Public views. The status is shown as a plain variant without the internal stamps.
  public type StatusView = {
    #Creating;
    #Open;
    #Locked;
    #Paid;
    #Refunding;
    #Completed : { askBlock : Nat; payoutBlock : Nat; at : Int };
    #Cancelled : { at : Int; refundBlock : Nat };
    #NeedsReview : Leg;
  };

  public type OfferView = {
    id : Nat;
    maker : Principal;
    side : Side;
    sellAmount : Nat;
    askAmount : Nat;
    createdAt : Int;
    expiresAt : Int;
    taker : ?Principal;
    status : StatusView;
    filled : Nat;
    minPart : Nat;
    swapHeld : Nat;
    // The payment in progress or under review, when there is one.
    part : ?Part;
  };

  public type OfferPage = { offers : [OfferView]; total : Nat };

  public type Summary = {
    openOffers : Nat;
    openGoldao : Nat;
    openIcp : Nat;
    tradesCount : Nat;
    goldao7d : Nat;
    icp7d : Nat;
  };

  public type DefiConfig = {
    goldaoLedger : Text;
    icpLedger : Text;
    goldaoFee : Nat;
    icpFee : Nat;
    goldaoMin : Nat;
    goldaoMax : Nat;
    icpMin : Nat;
    icpMax : Nat;
    minExpiryNs : Int;
    maxExpiryNs : Int;
    maxActivePerPrincipal : Nat;
    spenderSubaccount : Blob;
    pause : PauseReason;
    ledgersChecked : Bool;
    productionCanister : Text;
    enforceCanister : Bool;
    swapFeeBps : Nat;
    treasury : Text;
    // Time of the canister when this was read. The frontend uses it instead of the device clock.
    now : Int;
  };

  public type AdminView = {
    pause : PauseReason;
    ledgersChecked : Bool;
    needsReview : [OfferView];
    pending : [OfferView];
    events : [Event];
  };
};

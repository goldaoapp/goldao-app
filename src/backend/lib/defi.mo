import Map "mo:core/Map";
import Set "mo:core/Set";
import Nat "mo:core/Nat";
import Int "mo:core/Int";
import Array "mo:core/Array";
import VarArray "mo:core/VarArray";
import Text "mo:core/Text";
import Principal "mo:core/Principal";
import Icrc "icrc";
import Cfg "defi-config";
import Types "../types/defi";

// Pure logic of the DeFi desk: no await, no ledger calls. Every function takes the state or the
// offer it needs, so each rule can be tested alone.
module {
  type Asset = Types.Asset;
  type Side = Types.Side;
  type Leg = Types.Leg;
  type Status = Types.Status;
  type Offer = Types.Offer;
  type DefiState = Types.DefiState;

  public func emptyState() : DefiState {
    {
      var nextId = 1;
      var pause = #none;
      var ledgersChecked = false;
      offers = Map.empty();
      var trades = [];
      var events = [];
      var log = [];
    };
  };

  // Assets and their constants

  public func sellAsset(side : Side) : Asset {
    switch (side) { case (#sellGoldao) #goldao; case (#sellIcp) #icp };
  };

  public func askAsset(side : Side) : Asset {
    switch (side) { case (#sellGoldao) #icp; case (#sellIcp) #goldao };
  };

  public func feeOf(a : Asset) : Nat {
    switch (a) { case (#goldao) Cfg.GOLDAO_FEE; case (#icp) Cfg.ICP_FEE };
  };

  public func ledgerIdOf(a : Asset) : Text {
    switch (a) { case (#goldao) Cfg.GOLDAO_LEDGER; case (#icp) Cfg.ICP_LEDGER };
  };

  public func minOf(a : Asset) : Nat {
    switch (a) { case (#goldao) Cfg.GOLDAO_MIN; case (#icp) Cfg.ICP_MIN };
  };

  public func maxOf(a : Asset) : Nat {
    switch (a) { case (#goldao) Cfg.GOLDAO_MAX; case (#icp) Cfg.ICP_MAX };
  };

  // Subaccounts and memos

  // Escrow account of an offer: tag 0x01, then the id in 8 bytes (big endian), then zeros.
  public func escrowSub(id : Nat) : Blob {
    var rest = id;
    let bytes = VarArray.repeat<Nat8>(0, 32);
    bytes[0] := 0x01;
    var i : Nat = 8;
    while (i >= 1) {
      bytes[i] := (rest % 256).toNat8();
      rest := rest / 256;
      i -= 1;
    };
    bytes.toBlob();
  };

  // Spender account of the desk: the label "DEFI" followed by zeros. Users authorize this one, and
  // it is different from the account the game uses, so approvals never overwrite each other.
  public func spenderSub() : Blob {
    let bytes = VarArray.repeat<Nat8>(0, 32);
    bytes[0] := 0x44;
    bytes[1] := 0x45;
    bytes[2] := 0x46;
    bytes[3] := 0x49;
    bytes.toBlob();
  };

  func legCode(leg : Leg) : Text {
    switch (leg) {
      case (#deposit) "d";
      case (#ask) "a";
      case (#payout) "p";
      case (#refund) "r";
    };
  };

  // Memo of a leg. Different for every leg of every offer, and shorter than 32 bytes.
  public func memo(id : Nat, leg : Leg) : Blob {
    Text.encodeUtf8("d" # id.toText() # ":" # legCode(leg));
  };

  // Memo of the swap fee sent to the treasury.
  public func swapFeeMemo(id : Nat) : Blob {
    Text.encodeUtf8("d" # id.toText() # ":f");
  };

  // Validation of new offers

  public func termsError(side : Side, sellAmount : Nat, askAmount : Nat) : ?Text {
    let sa = sellAsset(side);
    let aa = askAsset(side);
    if (sellAmount < minOf(sa) or sellAmount > maxOf(sa)) return ?"The amount offered is outside the allowed range.";
    if (askAmount < minOf(aa) or askAmount > maxOf(aa)) return ?"The amount asked is outside the allowed range.";
    null;
  };

  public func expiryError(lifetimeNs : Int) : ?Text {
    if (lifetimeNs < Cfg.MIN_EXPIRY_NS or lifetimeNs > Cfg.MAX_EXPIRY_NS) return ?"The expiry is outside the allowed range.";
    null;
  };

  public func isClosed(s : Status) : Bool {
    switch (s) {
      case (#Completed(_)) true;
      case (#Cancelled(_)) true;
      case (_) false;
    };
  };

  public func activeCount(st : DefiState) : Nat {
    var n = 0;
    for (o in st.offers.values()) { if (not isClosed(o.status)) n += 1 };
    n;
  };

  public func activeCountOf(st : DefiState, p : Principal) : Nat {
    var n = 0;
    for (o in st.offers.values()) { if (o.maker == p and not isClosed(o.status)) n += 1 };
    n;
  };

  // An open offer past its expiry that nobody has advanced yet. With an owner, only that owner's.
  public func expiredOpen(st : DefiState, owner : ?Principal, now : Int) : ?Offer {
    for (o in st.offers.values()) {
      let mine = switch (owner) { case (?p) o.maker == p; case null true };
      if (mine and isExpired(o, now)) {
        switch (o.status) { case (#Open) return ?o; case (_) {} };
      };
    };
    null;
  };

  public let PENDING_TEXT = "You have a payment in progress. Wait for it to finish.";

  public func capsError(st : DefiState, maker : Principal) : ?Text {
    if (activeCount(st) >= Cfg.MAX_ACTIVE_OFFERS) return ?"The desk is full. Try again later.";
    if (activeCountOf(st, maker) >= Cfg.MAX_ACTIVE_PER_PRINCIPAL) return ?"You have too many active offers.";
    null;
  };

  // Amounts

  // Swap fee of a completed trade. Zero when it would not cover the ledger fee of sending it.
  public func swapFeeOf(o : Offer) : Nat {
    let fee = feeOf(sellAsset(o.side));
    let c = o.sellAmount * Cfg.SWAP_FEE_BPS / 10_000;
    if (c > fee) c else 0;
  };

  // What the taker receives from the escrow: the offer amount minus the ledger fee and the swap fee.
  // What is left in the escrow is exactly the swap fee.
  public func payoutAmount(o : Offer) : Nat {
    let cost = feeOf(sellAsset(o.side)) + swapFeeOf(o);
    if (o.sellAmount > cost) o.sellAmount - cost else 0;
  };

  // What the maker gets back from the escrow: the offer amount minus the ledger fee. No swap fee.
  public func refundAmount(o : Offer) : Nat {
    let fee = feeOf(sellAsset(o.side));
    if (o.sellAmount > fee) o.sellAmount - fee else 0;
  };

  // Ledger call arguments. Everything comes from the stored offer and the stamp kept in its status.

  public func depositArgs(o : Offer, me : Principal, stamp : Nat64) : Icrc.TransferFromArgs {
    {
      spender_subaccount = ?spenderSub();
      from = Icrc.account(o.maker);
      to = { owner = me; subaccount = ?escrowSub(o.id) };
      amount = o.sellAmount;
      fee = ?feeOf(sellAsset(o.side));
      memo = ?memo(o.id, #deposit);
      created_at_time = ?stamp;
    };
  };

  public func askArgs(o : Offer, taker : Principal, stamp : Nat64) : Icrc.TransferFromArgs {
    {
      spender_subaccount = ?spenderSub();
      from = Icrc.account(taker);
      to = Icrc.account(o.maker);
      amount = o.askAmount;
      fee = ?feeOf(askAsset(o.side));
      memo = ?memo(o.id, #ask);
      created_at_time = ?stamp;
    };
  };

  func escrowTransfer(o : Offer, to : Icrc.Account, amount : Nat, memo : Blob, stamp : Nat64) : Icrc.TransferArgs {
    {
      from_subaccount = ?escrowSub(o.id);
      to;
      amount;
      fee = ?feeOf(sellAsset(o.side));
      memo = ?memo;
      created_at_time = ?stamp;
    };
  };

  public func payoutArgs(o : Offer, taker : Principal, stamp : Nat64) : Icrc.TransferArgs {
    escrowTransfer(o, Icrc.account(taker), payoutAmount(o), memo(o.id, #payout), stamp);
  };

  public func refundArgs(o : Offer, stamp : Nat64) : Icrc.TransferArgs {
    escrowTransfer(o, Icrc.account(o.maker), refundAmount(o), memo(o.id, #refund), stamp);
  };

  // The swap fee goes to the fixed treasury account, minus the ledger fee of this transfer.
  public func swapFeeArgs(o : Offer, stamp : Nat64) : Icrc.TransferArgs {
    let c = swapFeeOf(o);
    let fee = feeOf(sellAsset(o.side));
    let amount = if (c > fee) c - fee else 0;
    escrowTransfer(o, Icrc.account(Principal.fromText(Cfg.TREASURY)), amount, swapFeeMemo(o.id), stamp);
  };

  // Time

  public func stampOf(now : Int) : Nat64 {
    Int.abs(now).toNat64();
  };

  // True when the ledger would no longer recognize a retry with this stamp.
  public func stampTooOld(stamp : Nat64, now : Int) : Bool {
    stampOf(now) >= stamp + Cfg.RETRY_WINDOW_NS;
  };

  // Rules of the public actions

  public func isExpired(o : Offer, now : Int) : Bool {
    now >= o.expiresAt;
  };

  public func acceptError(o : Offer, taker : Principal, expectedSide : Side, expectedSell : Nat, expectedAsk : Nat, now : Int) : ?Text {
    switch (o.status) {
      case (#Open) {};
      case (_) return ?"This offer is not open.";
    };
    if (isExpired(o, now)) return ?"This offer has expired.";
    if (o.maker == taker) return ?"You cannot accept your own offer.";
    // An offer must stay worth more than two ledger fees, or the release could leave nothing.
    if (o.sellAmount < 2 * feeOf(sellAsset(o.side))) return ?"This offer is too small for the current ledger fee.";
    if (o.side != expectedSide or o.sellAmount != expectedSell or o.askAmount != expectedAsk) return ?"The offer changed. Review it and try again.";
    null;
  };

  // Only the maker can cancel, and only while the offer is open. The cooldown does not apply.
  public func cancelError(o : Offer, caller : Principal) : ?Text {
    switch (o.status) {
      case (#Open) {};
      case (_) return ?"Only an open offer can be cancelled.";
    };
    if (o.maker != caller) return ?"Only the maker can cancel this offer.";
    null;
  };

  // Order book

  // Better price first: the lowest amount asked per unit offered. Ties go to the older offer.
  public func compareOffers(a : Offer, b : Offer) : { #less; #equal; #greater } {
    let l = a.askAmount * b.sellAmount;
    let r = b.askAmount * a.sellAmount;
    if (l < r) #less else if (l > r) #greater else if (a.id < b.id) #less else if (a.id > b.id) #greater else #equal;
  };

  public func takerOf(s : Status) : ?Principal {
    switch (s) {
      case (#Locked(d)) ?d.taker;
      case (#Paid(d)) ?d.taker;
      case (#Completed(d)) ?d.taker;
      case (#NeedsReview(d)) d.taker;
      case (_) null;
    };
  };

  public func statusView(s : Status) : Types.StatusView {
    switch (s) {
      case (#Creating(_)) #Creating;
      case (#Open) #Open;
      case (#Locked(_)) #Locked;
      case (#Paid(_)) #Paid;
      case (#Refunding(_)) #Refunding;
      case (#Completed(d)) #Completed({ askBlock = d.askBlock; payoutBlock = d.payoutBlock; at = d.at });
      case (#Cancelled(d)) #Cancelled(d);
      case (#NeedsReview(d)) #NeedsReview(d.leg);
    };
  };

  public func offerView(o : Offer) : Types.OfferView {
    {
      id = o.id;
      maker = o.maker;
      side = o.side;
      sellAmount = o.sellAmount;
      askAmount = o.askAmount;
      createdAt = o.createdAt;
      expiresAt = o.expiresAt;
      taker = takerOf(o.status);
      status = statusView(o.status);
    };
  };

  // Open offers of one side, best price first, one page.
  public func openOffers(st : DefiState, side : Side, now : Int, page : Nat) : Types.OfferPage {
    let all = st.offers.values().toArray().filter(func(o) { o.side == side and o.status == #Open and not isExpired(o, now) });
    let sorted = all.sort(compareOffers);
    let from = page * Cfg.PAGE_SIZE;
    let slice = Array.tabulate(
      if (from >= sorted.size()) 0 else Nat.min(Cfg.PAGE_SIZE, sorted.size() - from),
      func(i) { offerView(sorted[from + i]) },
    );
    { offers = slice; total = sorted.size() };
  };

  public func offersOf(st : DefiState, p : Principal) : [Types.OfferView] {
    let mine = st.offers.values().toArray().filter(func(o) { o.maker == p or takerOf(o.status) == ?p });
    Array.tabulate(mine.size(), func(i) { offerView(mine[mine.size() - 1 - i]) });
  };

  // Bookkeeping with bounded size

  // A warning is kept once per offer and code, so repeating a failing call cannot fill the buffer.
  // When the buffer is full the oldest line that is not critical goes first.
  public func addEvent(st : DefiState, at : Int, offerId : Nat, level : Types.EventLevel, code : Text, text : Text) {
    if (level == #warning and st.events.any(func(e) { e.offerId == offerId and e.code == code })) return;
    let all = st.events.concat([{ at; offerId; level; code; text }]);
    if (all.size() <= Cfg.MAX_EVENTS) {
      st.events := all;
      return;
    };
    let drop = switch (all.findIndex(func(e) { e.level != #critical })) {
      case (?i) i;
      case null 0;
    };
    st.events := Array.tabulate(all.size() - 1, func(i) { if (i < drop) all[i] else all[i + 1] });
  };

  public func addLog(st : DefiState, at : Int, offerId : Nat, by : Principal, code : Text, text : Text) {
    let all = st.log.concat([{ at; offerId; by; code; text }]);
    st.log := if (all.size() > Cfg.MAX_LOG) Array.tabulate(Cfg.MAX_LOG, func(i) { all[all.size() - Cfg.MAX_LOG + i] }) else all;
  };

  public func addTrade(st : DefiState, t : Types.Trade) {
    let all = st.trades.concat([t]);
    st.trades := if (all.size() > Cfg.MAX_TRADES) Array.tabulate(Cfg.MAX_TRADES, func(i) { all[all.size() - Cfg.MAX_TRADES + i] }) else all;
  };

  // Removes the oldest closed offers while there are more records than the cap.
  // Removes the oldest closed records past MAX_RECORDS. A trade whose swap fee is still in its
  // escrow is kept, so an admin can still send that fee.
  public func prune(st : DefiState, feePending : Set.Set<Nat>) {
    if (st.offers.size() <= Cfg.MAX_RECORDS) return;
    var excess : Nat = st.offers.size() - Cfg.MAX_RECORDS;
    let doomed = st.offers.entries().filterMap(func((id, o)) { if (isClosed(o.status) and not feePending.contains(id)) ?id else null }).toArray();
    var i = 0;
    while (excess > 0 and i < doomed.size()) {
      st.offers.remove(doomed[i]);
      excess -= 1;
      i += 1;
    };
  };

  public func summary(st : DefiState, now : Int) : Types.Summary {
    var openOffers = 0;
    var openGoldao = 0;
    var openIcp = 0;
    for (o in st.offers.values()) {
      if (o.status == #Open and not isExpired(o, now)) {
        openOffers += 1;
        switch (o.side) {
          case (#sellGoldao) openGoldao += o.sellAmount;
          case (#sellIcp) openIcp += o.sellAmount;
        };
      };
    };
    var goldao7d = 0;
    var icp7d = 0;
    for (t in st.trades.values()) {
      if (now - t.at < 7 * Cfg.DAY_NS) {
        goldao7d += t.goldao;
        icp7d += t.icp;
      };
    };
    { openOffers; openGoldao; openIcp; tradesCount = st.trades.size(); goldao7d; icp7d };
  };
};

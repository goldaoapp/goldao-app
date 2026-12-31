import Map "mo:core/Map";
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

  // Memo of a leg. Different for every leg of every offer and part, and shorter than 32 bytes.
  public func memo(id : Nat, leg : Leg, n : Nat) : Blob {
    Text.encodeUtf8("d" # id.toText() # ":" # legCode(leg) # (if (n == 0) "" else n.toText()));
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

  // Whether this offer pays a swap fee at all: the fee of the whole offer must cover the ledger fee
  // of sending it.
  public func paysSwapFee(o : Offer) : Bool {
    o.sellAmount * Cfg.SWAP_FEE_BPS / 10_000 > feeOf(sellAsset(o.side));
  };

  public func remaining(o : Offer) : Nat {
    if (o.sellAmount > o.filled) o.sellAmount - o.filled else 0;
  };

  // What the escrow must hold while no transfer out of it is in progress.
  public func expectedEscrow(o : Offer) : Nat {
    remaining(o) + o.swapHeld;
  };

  func divUp(a : Nat, b : Nat) : Nat {
    (a + b - 1) / b;
  };

  // What the maker is paid for the first `sold` units. Rounded up, and exact for the whole offer.
  func askUpTo(o : Offer, sold : Nat) : Nat {
    divUp(sold * o.askAmount, o.sellAmount);
  };

  // The amounts of the next part of `sell` units, as the offer stands now.
  public func partOf(o : Offer, sell : Nat, n : Nat) : Types.Part {
    let before = o.filled;
    let after = before + sell;
    let ask : Nat = askUpTo(o, after) - askUpTo(o, before);
    let swap : Nat = if (paysSwapFee(o)) after * Cfg.SWAP_FEE_BPS / 10_000 - before * Cfg.SWAP_FEE_BPS / 10_000 else 0;
    { n; sell; ask; swap; askFee = feeOf(askAsset(o.side)); sellFee = feeOf(sellAsset(o.side)) };
  };

  // The part with the current fee of the release. Only for a release that was never attempted, or
  // that is known not to have happened.
  public func withCurrentSellFee(o : Offer, part : Types.Part) : Types.Part {
    { part with sellFee = feeOf(sellAsset(o.side)) };
  };

  // Smallest part of this offer: the minimum of each asset and 1/MAX_PARTS of the offer.
  public func minPart(o : Offer) : Nat {
    let byShare = divUp(o.sellAmount, Cfg.MAX_PARTS);
    let byAsk = divUp(minOf(askAsset(o.side)) * o.sellAmount, o.askAmount);
    Nat.max(minOf(sellAsset(o.side)), Nat.max(byShare, byAsk));
  };

  // Taking all that is left is always allowed. A smaller part must reach the minimum and leave at
  // least the minimum, so nothing is left that nobody could take.
  public func sizeError(o : Offer, sell : Nat) : ?Text {
    let rest = remaining(o);
    if (sell > rest) return ?"There is not that much left in this offer.";
    if (sell < rest) {
      let min = minPart(o);
      if (sell < min) return ?"The amount is below the minimum of this offer.";
      if (rest - sell : Nat < min) return ?"What would be left is below the minimum. Take less or take all of it.";
    };
    // A part must stay worth more than two ledger fees, or the release could leave nothing.
    if (sell < 2 * feeOf(sellAsset(o.side))) return ?"This offer is too small for the current ledger fee.";
    null;
  };

  // What the buyer of a part receives from the escrow: the part minus the ledger fee and its share of
  // the swap fee, which stays in the escrow.
  public func payoutAmount(part : Types.Part) : Nat {
    let cost = part.sellFee + part.swap;
    if (part.sell > cost) part.sell - cost else 0;
  };

  // A held swap fee too small to be sent goes back to the maker with the refund.
  public func foldedSwapFee(o : Offer) : Nat {
    if (o.swapHeld <= feeOf(sellAsset(o.side))) o.swapHeld else 0;
  };

  // What the maker gets back from the escrow: what is left, minus the ledger fee.
  public func refundAmount(o : Offer) : Nat {
    let fee = feeOf(sellAsset(o.side));
    let total = remaining(o) + foldedSwapFee(o);
    if (total > fee) total - fee else 0;
  };

  // Ledger call arguments. Everything comes from the stored offer and the stamp kept in its status.

  public func depositArgs(o : Offer, me : Principal, stamp : Nat64) : Icrc.TransferFromArgs {
    {
      spender_subaccount = ?spenderSub();
      from = Icrc.account(o.maker);
      to = { owner = me; subaccount = ?escrowSub(o.id) };
      amount = o.sellAmount;
      fee = ?feeOf(sellAsset(o.side));
      memo = ?memo(o.id, #deposit, 0);
      created_at_time = ?stamp;
    };
  };

  public func askArgs(o : Offer, part : Types.Part, taker : Principal, stamp : Nat64) : Icrc.TransferFromArgs {
    {
      spender_subaccount = ?spenderSub();
      from = Icrc.account(taker);
      to = Icrc.account(o.maker);
      amount = part.ask;
      fee = ?part.askFee;
      memo = ?memo(o.id, #ask, part.n);
      created_at_time = ?stamp;
    };
  };

  func escrowTransfer(o : Offer, to : Icrc.Account, amount : Nat, fee : Nat, memo : Blob, stamp : Nat64) : Icrc.TransferArgs {
    {
      from_subaccount = ?escrowSub(o.id);
      to;
      amount;
      fee = ?fee;
      memo = ?memo;
      created_at_time = ?stamp;
    };
  };

  public func payoutArgs(o : Offer, part : Types.Part, taker : Principal, stamp : Nat64) : Icrc.TransferArgs {
    escrowTransfer(o, Icrc.account(taker), payoutAmount(part), part.sellFee, memo(o.id, #payout, part.n), stamp);
  };

  public func refundArgs(o : Offer, stamp : Nat64) : Icrc.TransferArgs {
    escrowTransfer(o, Icrc.account(o.maker), refundAmount(o), feeOf(sellAsset(o.side)), memo(o.id, #refund, 0), stamp);
  };

  // The swap fee goes to the fixed treasury account, minus the ledger fee of this transfer.
  public func swapFeeArgs(o : Offer, stamp : Nat64) : Icrc.TransferArgs {
    let fee = feeOf(sellAsset(o.side));
    let amount = if (o.swapHeld > fee) o.swapHeld - fee else 0;
    escrowTransfer(o, Icrc.account(Principal.fromText(Cfg.TREASURY)), amount, fee, swapFeeMemo(o.id), stamp);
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

  public func acceptError(o : Offer, taker : Principal, expectedSide : Side, expectedSell : Nat, expectedAsk : Nat, expectedFilled : Nat, sell : Nat, now : Int) : ?Text {
    switch (o.status) {
      case (#Open) {};
      case (_) return ?"This offer is not open.";
    };
    if (isExpired(o, now)) return ?"This offer has expired.";
    if (o.maker == taker) return ?"You cannot accept your own offer.";
    if (o.side != expectedSide or o.sellAmount != expectedSell or o.askAmount != expectedAsk) return ?"The offer changed. Review it and try again.";
    // The buyer states how much was sold when they chose, so a repeated call cannot buy twice.
    if (o.filled != expectedFilled) return ?"Someone else took part of this offer first. Review it again.";
    sizeError(o, sell);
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

  public func partIn(s : Status) : ?Types.Part {
    switch (s) {
      case (#Locked(d)) ?d.part;
      case (#Paid(d)) ?d.part;
      case (#NeedsReview(d)) d.part;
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
      filled = o.filled;
      minPart = minPart(o);
      swapHeld = o.swapHeld;
      part = partIn(o.status);
    };
  };

  // Open offers of one side, best price first, one page. With `partly` false, offers that already
  // sold a part are left out.
  public func openOffers(st : DefiState, side : Side, now : Int, page : Nat, partly : Bool) : Types.OfferPage {
    let all = st.offers.values().toArray().filter(func(o) { o.side == side and o.status == #Open and not isExpired(o, now) and (partly or o.filled == 0) });
    let sorted = all.sort(compareOffers);
    let from = page * Cfg.PAGE_SIZE;
    let slice = Array.tabulate(
      if (from >= sorted.size()) 0 else Nat.min(Cfg.PAGE_SIZE, sorted.size() - from),
      func(i) { offerView(sorted[from + i]) },
    );
    { offers = slice; total = sorted.size() };
  };

  // Offers made by `p`, and those where a payment of `p` is in progress or under review. What `p`
  // already bought is listed with the trades.
  public func offersOf(st : DefiState, p : Principal) : [Types.OfferView] {
    let mine = st.offers.values().toArray().filter(func(o) { o.maker == p or (partIn(o.status) != null and takerOf(o.status) == ?p) });
    Array.tabulate(mine.size(), func(i) { offerView(mine[mine.size() - 1 - i]) });
  };

  public func tradeView(t : Types.Trade) : Types.TradeView {
    { offerId = t.offerId; at = t.at; side = t.side; goldao = t.goldao; icp = t.icp; askBlock = t.askBlock; payoutBlock = t.payoutBlock; n = t.n };
  };

  // What happened with one part, from what is stored. Nothing is deduced from a missing record.
  public func fillStatus(st : DefiState, id : Nat, n : Nat) : Types.FillStatus {
    if (st.trades.any(func(t) { t.offerId == id and t.n == n })) return #completed;
    let o = switch (st.offers.get(id)) { case (?o) o; case null return #unknown };
    switch (partIn(o.status)) { case (?part) { if (part.n == n) return #pending }; case null {} };
    if (o.unpaid.any(func(x) { x == n })) return #notPaid;
    #unknown;
  };

  public func addUnpaid(o : Offer, n : Nat) {
    let all = o.unpaid.concat([n]);
    o.unpaid := if (all.size() > Cfg.MAX_UNPAID) Array.tabulate(Cfg.MAX_UNPAID, func(i) { all[all.size() - Cfg.MAX_UNPAID + i] }) else all;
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

  // Removes the oldest closed records past MAX_RECORDS. An offer whose swap fee is still in its
  // escrow is kept, so an admin can still send that fee.
  public func prune(st : DefiState) {
    if (st.offers.size() <= Cfg.MAX_RECORDS) return;
    var excess : Nat = st.offers.size() - Cfg.MAX_RECORDS;
    let doomed = st.offers.entries().filterMap(func((id, o)) { if (isClosed(o.status) and o.swapHeld == 0) ?id else null }).toArray();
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
          case (#sellGoldao) openGoldao += remaining(o);
          case (#sellIcp) openIcp += remaining(o);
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

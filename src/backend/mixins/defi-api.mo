import Map "mo:core/Map";
import Nat "mo:core/Nat";
import Int "mo:core/Int";
import Principal "mo:core/Principal";
import Result "mo:core/Result";
import Time "mo:core/Time";
import Prim "mo:⛔";
import Admins "../lib/admins";
import Icrc "../lib/icrc";
import Cfg "../lib/defi-config";
import Defi "../lib/defi";
import DefiLedger "../lib/defi-ledger";
import DefiBlocks "../lib/defi-blocks";
import Types "../types/defi";

// DEFI DESK API. Offers between GOLDAO and ICP with the funds of the maker held in escrow.
// This file does not use anything from the game. It talks to the two ledgers and to the admin list.
mixin (
  defiState : Types.DefiState,
) {

  // In memory only. A lock keeps two calls from sending the same ledger call at the same time.
  // A lock older than LOCK_STALE_NS is ignored, so a lost lock never blocks an offer.
  transient let dLocks = Map.empty<Nat, Int>();

  // Outcome of one ledger call.
  type DAnswer = { #done : Nat; #refused : Text; #badFee; #tooOld; #noAnswer };

  func dTryLock(id : Nat) : Bool {
    let now = Time.now();
    switch (dLocks.get(id)) {
      case (?t) { if (now - t < Cfg.LOCK_STALE_NS) return false };
      case null {};
    };
    dLocks.add(id, now);
    true;
  };

  func dUnlock(id : Nat) {
    dLocks.remove(id);
  };

  func dEvent(id : Nat, level : Types.EventLevel, code : Text, text : Text) {
    Defi.addEvent(defiState, Time.now(), id, level, code, text);
  };

  // One line of the operations log.
  func dLog(id : Nat, by : Principal, code : Text, text : Text) {
    Defi.addLog(defiState, Time.now(), id, by, code, text);
  };

  // The principal of this canister. It can only be read from code that runs in a call.
  func dMe<system>() : Principal {
    Prim.getSelfPrincipal<system>();
  };

  func dIsAdmin(p : Principal) : Bool {
    not p.isAnonymous() and Admins.isBootstrapAdmin(p);
  };

  func dCanisterOk<system>() : Bool {
    not Cfg.ENFORCE_CANISTER or dMe<system>().toText() == Cfg.PRODUCTION_CANISTER;
  };

  // Null when new offers and new accepts are allowed.
  func dClosedReason<system>() : ?Text {
    if (defiState.pause != #none) return ?"The desk is paused.";
    if (not dCanisterOk<system>()) return ?"The desk is read only on this canister.";
    if (not defiState.ledgersChecked) return ?"The desk is not ready yet.";
    null;
  };

  func dErrorText(e : { #BadFee : { expected_fee : Nat }; #BadBurn : { min_burn_amount : Nat }; #InsufficientFunds : { balance : Nat }; #InsufficientAllowance : { allowance : Nat }; #TooOld; #CreatedInFuture : { ledger_time : Nat64 }; #Duplicate : { duplicate_of : Nat }; #TemporarilyUnavailable; #GenericError : { error_code : Nat; message : Text } }) : Text {
    switch (e) {
      case (#InsufficientFunds(_)) "Not enough balance.";
      case (#InsufficientAllowance(_)) "The authorization is missing, too small or expired.";
      case (#TemporarilyUnavailable) "The ledger is busy. Try again.";
      case (#CreatedInFuture(_)) "The ledger clock does not match. Try again.";
      case (#GenericError(g)) g.message;
      case (_) "The ledger refused the transfer.";
    };
  };

  // Transfer and transfer_from answer with the same variants for every case handled here.
  func dClassify(r : ?Icrc.TransferFromResult) : DAnswer {
    switch (r) {
      case null #noAnswer;
      case (?#Ok(b)) #done(b);
      case (?#Err(#Duplicate(d))) #done(d.duplicate_of);
      case (?#Err(#TooOld)) #tooOld;
      case (?#Err(#BadFee(_))) #badFee;
      case (?#Err(e)) #refused(dErrorText(e));
    };
  };

  // A fee change at the ledger pauses new offers and new accepts. Calls in progress are not touched.
  func dBadFee(id : Nat, leg : Text) {
    if (defiState.pause == #none) defiState.pause := #badFee;
    defiState.ledgersChecked := false;
    dEvent(id, #critical, "bad_fee", "The ledger rejected the fee on the " # leg # " leg. The desk is paused.");
  };

  // A retry keeps the ledger fee its part started with. After a fee change the ledger refuses it,
  // which is expected and does not pause the desk again.
  func dPartBadFee(id : Nat, leg : Text, partFee : Nat, asset : Types.Asset) {
    if (partFee == Defi.feeOf(asset)) dBadFee(id, leg)
    else dEvent(id, #warning, "old_fee", "The ledger no longer takes the fee of this payment. It goes to review.");
  };

  // A ledger call that succeeded after the offer had already moved on. Kept for the admin.
  func dLate(id : Nat, answer : DAnswer, leg : Text) {
    switch (answer) {
      case (#done(block)) dEvent(id, #critical, "late_done", "The " # leg # " leg succeeded in block " # block.toText() # " after the offer had moved on.");
      case (_) {};
    };
  };

  func dReview(o : Types.Offer, leg : Types.Leg, taker : ?Principal, askBlock : ?Nat, stamp : Nat64, part : ?Types.Part) {
    o.status := #NeedsReview({ leg; taker; askBlock; stamp; part });
    dEvent(o.id, #critical, "needs_review", "A ledger call has no confirmed result. The admin must review it.");
  };

  // Steps. Each one runs with the lock of the offer held by the public method that called it.
  // The first attempt of a deposit or of an ask can be undone when the ledger refuses it.
  // A retry never undoes anything: an answer other than success only leaves the offer as it was,
  // because the first attempt may have been executed.

  func dDeposit(id : Nat, first : Bool) : async* ?Text {
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return null };
    let stamp = switch (o.status) { case (#Creating(d)) d.stamp; case (_) return null };
    if (not first and Defi.stampTooOld(stamp, Time.now())) {
      dReview(o, #deposit, null, null, stamp, null);
      return null;
    };
    // Before a retry the escrow is read: a deposit that already arrived is never sent again.
    if (not first) {
      let escrow = { owner = dMe<system>(); subaccount = ?Defi.escrowSub(id) };
      let balance = await* DefiLedger.balanceOf(Defi.ledgerIdOf(Defi.sellAsset(o.side)), escrow);
      switch (o.status) {
        case (#Creating(d)) { if (d.stamp != stamp) return null };
        case (_) return null;
      };
      switch (balance) {
        case (?b) {
          if (b >= o.sellAmount) {
            o.status := #Open;
            dLog(id, o.maker, "created", "Offer is open.");
            return null;
          };
        };
        case null return null;
      };
    };
    let answer = dClassify(await* DefiLedger.transferFrom(Defi.ledgerIdOf(Defi.sellAsset(o.side)), Defi.depositArgs(o, dMe<system>(), stamp)));
    switch (o.status) {
      case (#Creating(d)) { if (d.stamp != stamp) { dLate(id, answer, "deposit"); return null } };
      case (_) { dLate(id, answer, "deposit"); return null };
    };
    switch (answer) {
      case (#done(_)) {
        o.status := #Open;
        dLog(id, o.maker, "created", "Offer is open.");
        null;
      };
      case (#refused(msg)) {
        if (first) { defiState.offers.remove(id); ?msg } else { dEvent(id, #warning, "deposit_retry", msg); null };
      };
      case (#badFee) {
        dBadFee(id, "deposit");
        if (first) { defiState.offers.remove(id); ?"The desk is paused." } else null;
      };
      case (#tooOld) { dReview(o, #deposit, null, null, stamp, null); null };
      case (#noAnswer) null;
    };
  };

  // A first accept that failed: the offer is open again.
  func dReopen(o : Types.Offer, n : Nat, reason : Text) {
    Defi.addUnpaid(o, n);
    o.status := #Open;
    dEvent(o.id, #warning, "accept_failed", reason);
  };

  // Starts the refund of an offer that expired.
  func dExpire(o : Types.Offer, by : Principal) : async* () {
    o.status := #Refunding({ stamp = Defi.stampOf(Time.now()) });
    dLog(o.id, by, "expired", "The offer expired and the refund was started.");
    await* dRefund(o.id);
  };

  // When a limit is reached because of expired offers nobody has advanced, one of them is closed
  // here so the new offer can take its place.
  func dReclaim(maker : Principal) : async* () {
    let own = Defi.activeCountOf(defiState, maker) >= Cfg.MAX_ACTIVE_PER_PRINCIPAL;
    if (not own and Defi.activeCount(defiState) < Cfg.MAX_ACTIVE_OFFERS) return;
    let found = Defi.expiredOpen(defiState, if own ?maker else null, Time.now());
    switch (found) {
      case (?o) {
        if (not dTryLock(o.id)) return;
        try { await* dExpire(o, maker) } finally { dUnlock(o.id) };
      };
      case null {};
    };
  };

  // Null when the maker has the balance and a valid authorization for the deposit and its fee.
  func dMakerCanFund<system>(maker : Principal, side : Types.Side, sellAmount : Nat) : async* ?Text {
    let asset = Defi.sellAsset(side);
    let need = sellAmount + Defi.feeOf(asset);
    let spender = { owner = dMe<system>(); subaccount = ?Defi.spenderSub() };
    switch (await* DefiLedger.balanceAndAllowance(Defi.ledgerIdOf(asset), Icrc.account(maker), spender)) {
      case null ?"The ledger did not answer. Try again.";
      case (?(balance, a)) {
        if (balance < need) return ?"Not enough balance.";
        let expired = switch (a.expires_at) { case (?t) t.toNat() <= Time.now().toNat() + Cfg.ALLOWANCE_MARGIN_NS; case null false };
        if (a.allowance < need or expired) return ?"The authorization is missing, too small or expired.";
        null;
      };
    };
  };

  // A payment of this person to a maker that has no confirmed result yet.
  func dPaymentPending(p : Principal) : Bool {
    for (o in defiState.offers.values()) {
      switch (o.status) {
        case (#Locked(d)) { if (d.taker == p) return true };
        case (#NeedsReview(r)) { if (r.leg == #ask and r.taker == ?p) return true };
        case (_) {};
      };
    };
    false;
  };

  // Whether the taker can pay the ask and its fee, and whether the ledger of the payout still charges
  // the fee the desk was built for. The three reads are asked at the same time. A fee change at the
  // ledger of the ask is refused by that ledger before anything moves, so only the payout ledger is read.
  func dAcceptReads<system>(o : Types.Offer, part : Types.Part, taker : Principal) : async* { #ok; #refused : Text; #feeChanged; #noAnswer } {
    let ask = Defi.askAsset(o.side);
    let sell = Defi.sellAsset(o.side);
    let need = part.ask + Defi.feeOf(ask);
    let spender = { owner = dMe<system>(); subaccount = ?Defi.spenderSub() };
    switch (await* DefiLedger.balanceAllowanceAndFee(Defi.ledgerIdOf(ask), Icrc.account(taker), spender, Defi.ledgerIdOf(sell))) {
      case null #noAnswer;
      case (?(balance, a, fee)) {
        if (balance < need) return #refused("Not enough balance.");
        let expired = switch (a.expires_at) { case (?t) t.toNat() <= Time.now().toNat() + Cfg.ALLOWANCE_MARGIN_NS; case null false };
        if (a.allowance < need or expired) return #refused("The authorization is missing, too small or expired.");
        if (fee == Defi.feeOf(sell)) #ok else #feeChanged;
      };
    };
  };

  func dAsk(id : Nat, first : Bool) : async* ?Text {
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return null };
    let (taker, stamp, part) = switch (o.status) { case (#Locked(d)) (d.taker, d.stamp, d.part); case (_) return null };
    if (not first and Defi.stampTooOld(stamp, Time.now())) {
      dReview(o, #ask, ?taker, null, stamp, ?part);
      return null;
    };
    let raw = await* DefiLedger.transferFrom(Defi.ledgerIdOf(Defi.askAsset(o.side)), Defi.askArgs(o, part, taker, stamp));
    let answer = dClassify(raw);
    switch (o.status) {
      case (#Locked(d)) { if (d.stamp != stamp or d.taker != taker) { dLate(id, answer, "ask"); return null } };
      case (_) { dLate(id, answer, "ask"); return null };
    };
    switch (answer) {
      case (#done(block)) {
        o.status := #Paid({ taker; askBlock = block; payoutStamp = Defi.stampOf(Time.now()); part = Defi.withCurrentSellFee(o, part) });
        dLog(id, taker, "paid", "The taker paid the maker.");
        null;
      };
      // A first attempt that is refused never paid. On a retry only a refusal for funds or
      // authorization proves it: the ledgers check those after the duplicate check, so a payment
      // already made would answer Duplicate. Any other refusal on a retry leaves the offer as it is.
      // This holds while the retry is the same transfer: fees are not changed with offers in Locked.
      case (#refused(msg)) {
        let unpaid = switch (raw) {
          case (?#Err(#InsufficientFunds(_))) true;
          case (?#Err(#InsufficientAllowance(_))) true;
          case (_) false;
        };
        if (first or unpaid) {
          dReopen(o, part.n, msg);
          if (first) ?msg else null;
        } else {
          dEvent(id, #warning, "ask_retry", msg);
          null;
        };
      };
      case (#badFee) {
        dPartBadFee(id, "ask", part.askFee, Defi.askAsset(o.side));
        if (first) { dReopen(o, part.n, "Fee mismatch."); ?"The desk is paused." } else null;
      };
      case (#tooOld) { dReview(o, #ask, ?taker, null, stamp, ?part); null };
      case (#noAnswer) null;
    };
  };

  func dPayout(id : Nat) : async* () {
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return };
    let (taker, askBlock, stamp, part) = switch (o.status) { case (#Paid(d)) (d.taker, d.askBlock, d.payoutStamp, d.part); case (_) return };
    if (Defi.stampTooOld(stamp, Time.now())) {
      dReview(o, #payout, ?taker, ?askBlock, stamp, ?part);
      return;
    };
    let answer = dClassify(await* DefiLedger.transfer(Defi.ledgerIdOf(Defi.sellAsset(o.side)), Defi.payoutArgs(o, part, taker, stamp)));
    switch (o.status) {
      case (#Paid(d)) { if (d.payoutStamp != stamp or d.part.n != part.n) { dLate(id, answer, "payout"); return } };
      case (_) { dLate(id, answer, "payout"); return };
    };
    switch (answer) {
      case (#done(block)) {
        await* dDelivered(o, part, taker, askBlock, block);
        dLog(id, taker, "completed", "The taker received the funds.");
      };
      case (#refused(msg)) { dEvent(id, #warning, "payout_failed", msg) };
      case (#badFee) { dPartBadFee(id, "payout", part.sellFee, Defi.sellAsset(o.side)) };
      case (#tooOld) { dReview(o, #payout, ?taker, ?askBlock, stamp, ?part) };
      case (#noAnswer) {};
    };
  };

  // A part reached its buyer. The offer is completed when nothing is left, and open again otherwise.
  func dDelivered(o : Types.Offer, part : Types.Part, taker : Principal, askBlock : Nat, payoutBlock : Nat) : async* () {
    let now = Time.now();
    o.filled += part.sell;
    o.swapHeld += part.swap;
    dRecordTrade(o, part, taker, askBlock, payoutBlock, now);
    if (Defi.remaining(o) > 0) {
      o.status := #Open;
    } else {
      o.status := #Completed({ taker; askBlock; payoutBlock; at = now });
      ignore await* dSwapFee(o);
    };
  };

  // Sends the swap fee held in the escrow of a closed offer to the treasury. While the offer is not
  // closed the escrow also holds funds of the maker, so nothing is sent.
  func dSwapFee(o : Types.Offer) : async* Bool {
    switch (o.status) {
      case (#Completed(_)) {};
      case (#Cancelled(_)) {};
      case (_) return false;
    };
    if (o.swapHeld <= Defi.feeOf(Defi.sellAsset(o.side))) return true;
    let answer = dClassify(await* DefiLedger.transfer(Defi.ledgerIdOf(Defi.sellAsset(o.side)), Defi.swapFeeArgs(o, Defi.stampOf(Time.now()))));
    switch (answer) {
      case (#done(block)) {
        o.swapHeld := 0;
        dLog(o.id, Principal.fromText(Cfg.TREASURY), "swap_fee", "The swap fee was sent to the treasury in block " # block.toText() # ".");
        true;
      };
      case (#badFee) { dBadFee(o.id, "swap fee"); false };
      case (_) {
        dEvent(o.id, #critical, "swap_fee_pending", "The swap fee is still in the escrow. An admin can send it to the treasury.");
        false;
      };
    };
  };

  func dRecordTrade(o : Types.Offer, part : Types.Part, taker : Principal, askBlock : Nat, payoutBlock : Nat, now : Int) {
    let (goldao, icp) = switch (o.side) {
      case (#sellGoldao) (part.sell, part.ask);
      case (#sellIcp) (part.ask, part.sell);
    };
    Defi.addTrade(defiState, { offerId = o.id; at = now; side = o.side; goldao; icp; askBlock; payoutBlock; n = part.n; taker = ?taker });
  };

  // The refund arrived. A swap fee held from parts already sold is sent afterwards.
  func dClosed(o : Types.Offer, refundBlock : Nat) : async* () {
    let folded = Defi.foldedSwapFee(o);
    o.status := #Cancelled({ at = Time.now(); refundBlock });
    o.swapHeld -= folded;
    ignore await* dSwapFee(o);
  };

  func dRefund(id : Nat) : async* () {
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return };
    let stamp = switch (o.status) { case (#Refunding(d)) d.stamp; case (_) return };
    if (Defi.stampTooOld(stamp, Time.now())) {
      dReview(o, #refund, null, null, stamp, null);
      return;
    };
    let answer = dClassify(await* DefiLedger.transfer(Defi.ledgerIdOf(Defi.sellAsset(o.side)), Defi.refundArgs(o, stamp)));
    switch (o.status) {
      case (#Refunding(d)) { if (d.stamp != stamp) { dLate(id, answer, "refund"); return } };
      case (_) { dLate(id, answer, "refund"); return };
    };
    switch (answer) {
      case (#done(block)) {
        dLog(id, o.maker, "cancelled", "The maker received the funds back.");
        await* dClosed(o, block);
      };
      case (#refused(msg)) { dEvent(id, #warning, "refund_failed", msg) };
      case (#badFee) { dBadFee(id, "refund") };
      case (#tooOld) { dReview(o, #refund, null, null, stamp, null) };
      case (#noAnswer) {};
    };
  };

  func dView(id : Nat) : Result.Result<Types.StatusView, Text> {
    switch (defiState.offers.get(id)) {
      case (?o) #ok(Defi.statusView(o.status));
      case null #err("The offer was removed because it was never funded.");
    };
  };

  // Public: offers

  public shared ({ caller }) func defiCreateOffer(side : Types.Side, sellAmount : Nat, askAmount : Nat, expiresInSeconds : Nat) : async Result.Result<Nat, Text> {
    if (caller.isAnonymous()) return #err("Sign in first.");
    switch (dClosedReason<system>()) { case (?r) return #err(r); case null {} };
    switch (Defi.termsError(side, sellAmount, askAmount)) { case (?e) return #err(e); case null {} };
    let now = Time.now();
    switch (Defi.expiryError(expiresInSeconds * 1_000_000_000)) { case (?e) return #err(e); case null {} };
    let lifetime : Int = expiresInSeconds * 1_000_000_000;
    if (dPaymentPending(caller)) return #err(Defi.PENDING_TEXT);
    // The maker must be able to fund the escrow before the offer takes a place on the desk.
    switch (await* dMakerCanFund<system>(caller, side, sellAmount)) { case (?e) return #err(e); case null {} };
    Defi.prune(defiState);
    await* dReclaim(caller);
    switch (dClosedReason<system>()) { case (?r) return #err(r); case null {} };
    if (dPaymentPending(caller)) return #err(Defi.PENDING_TEXT);
    switch (Defi.capsError(defiState, caller)) { case (?e) return #err(e); case null {} };
    let id = defiState.nextId;
    defiState.nextId += 1;
    let offer : Types.Offer = {
      id;
      maker = caller;
      side;
      sellAmount;
      askAmount;
      createdAt = now;
      expiresAt = now + lifetime;
      var status = #Creating({ stamp = Defi.stampOf(now) });
      var acceptAfter = 0;
      var filled = 0;
      var fills = 0;
      var swapHeld = 0;
      var unpaid = [];
    };
    defiState.offers.add(id, offer);
    ignore dTryLock(id);
    let failure = try { await* dDeposit(id, true) } finally { dUnlock(id) };
    switch (failure) {
      case (?msg) #err(msg);
      case null #ok(id);
    };
  };

  // Checks, locks and pays.
  func dAccept<system>(caller : Principal, id : Nat, expectedSide : Types.Side, expectedSell : Nat, expectedAsk : Nat, expectedFeeBps : Nat, expectedFilled : Nat, sell : Nat) : async* Result.Result<Types.Accepted, Text> {
    if (caller.isAnonymous()) return #err("Sign in first.");
    if (expectedFeeBps != Cfg.SWAP_FEE_BPS) return #err("The swap fee changed. Review the offer and try again.");
    switch (dClosedReason<system>()) { case (?r) return #err(r); case null {} };
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return #err("Offer not found.") };
    let now = Time.now();
    switch (Defi.acceptError(o, caller, expectedSide, expectedSell, expectedAsk, expectedFilled, sell, now)) { case (?e) return #err(e); case null {} };
    if (dPaymentPending(caller)) return #err(Defi.PENDING_TEXT);
    // The taker must be able to pay before the offer is touched. A taker without balance or
    // authorization is refused here and neither locks nor delays the offer. No lock is held
    // during these checks, so the maker can cancel at any time. A fee change at the payout ledger
    // is caught here too, before the taker pays.
    switch (await* dAcceptReads<system>(o, Defi.partOf(o, sell, 0), caller)) {
      case (#ok) {};
      case (#refused(e)) {
        // Only the admin sees this in the events. The public log is not touched by refused accepts.
        // A warning is kept once per offer, so repeated refused accepts cannot push other events out.
        dEvent(id, #warning, "accept_denied", e);
        return #err(e);
      };
      case (#feeChanged) {
        dBadFee(id, "accept check");
        return #err("The desk is paused.");
      };
      case (#noAnswer) return #err("The ledger did not answer. Try again.");
    };
    // Everything may have changed during the checks.
    let now2 = Time.now();
    switch (Defi.acceptError(o, caller, expectedSide, expectedSell, expectedAsk, expectedFilled, sell, now2)) { case (?e) return #err(e); case null {} };
    if (dPaymentPending(caller)) return #err(Defi.PENDING_TEXT);
    if (not dTryLock(id)) return #err("This offer is busy. Try again.");
    o.fills += 1;
    let n = o.fills;
    o.status := #Locked({ taker = caller; at = now2; stamp = Defi.stampOf(now2); part = Defi.partOf(o, sell, n) });
    let failure = try {
      let f = await* dAsk(id, true);
      switch (f) { case null { await* dPayout(id) }; case (?_) {} };
      f;
    } finally { dUnlock(id) };
    switch (failure) {
      case (?msg) #err(msg);
      case null {
        switch (dView(id)) { case (#ok(status)) #ok({ n; status }); case (#err(e)) #err(e) };
      };
    };
  };

  // Replaced by defiAcceptPart. Kept so a page loaded before the change is told to reload.
  public shared func defiAcceptOffer(_ : Nat, _ : Types.Side, _ : Nat, _ : Nat, _ : Nat) : async Result.Result<Types.StatusView, Text> {
    #err("The app was updated. Reload the page to continue.");
  };

  // Buys `sell` units of an offer. `expectedFilled` is what had been sold when the buyer chose.
  public shared ({ caller }) func defiAcceptPart(id : Nat, expectedSide : Types.Side, expectedSell : Nat, expectedAsk : Nat, expectedFeeBps : Nat, expectedFilled : Nat, sell : Nat) : async Result.Result<Types.Accepted, Text> {
    await* dAccept<system>(caller, id, expectedSide, expectedSell, expectedAsk, expectedFeeBps, expectedFilled, sell);
  };

  public shared ({ caller }) func defiCancelOffer(id : Nat) : async Result.Result<Types.StatusView, Text> {
    if (caller.isAnonymous()) return #err("Sign in first.");
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return #err("Offer not found.") };
    switch (Defi.cancelError(o, caller)) { case (?e) return #err(e); case null {} };
    if (not dTryLock(id)) return #err("This offer is busy. Try again.");
    o.status := #Refunding({ stamp = Defi.stampOf(Time.now()) });
    dLog(id, caller, "cancel", "The maker cancelled the offer.");
    try { await* dRefund(id) } finally { dUnlock(id) };
    dView(id);
  };

  // Moves forward whatever is pending in an offer. Anyone can call it. It reuses the stored
  // timestamps, so repeating it can never move funds twice.
  public shared ({ caller }) func defiAdvance(id : Nat) : async Result.Result<Types.StatusView, Text> {
    if (caller.isAnonymous()) return #err("Sign in first.");
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return #err("Offer not found.") };
    let pending = switch (o.status) {
      case (#Creating(_)) true;
      case (#Locked(_)) true;
      case (#Paid(_)) true;
      case (#Refunding(_)) true;
      case (#Open) Defi.isExpired(o, Time.now());
      case (_) false;
    };
    if (not pending) return #err("Nothing to advance.");
    // A deposit in progress can only be retried by its maker or an admin, so a new authorization of
    // the maker is never spent by someone else. A payment in progress can also be pushed by the maker,
    // so the taker cannot choose when it is retried. While it is pending the taker cannot start
    // another operation on the desk, so no other authorization of the taker can be spent by it.
    switch (o.status) {
      case (#Creating(_)) { if (caller != o.maker and not dIsAdmin(caller)) return #err("Only the maker can push this offer.") };
      case (#Locked(d)) { if (caller != d.taker and caller != o.maker and not dIsAdmin(caller)) return #err("Only the maker or the taker can push this offer.") };
      case (_) {};
    };
    if (not dTryLock(id)) return #err("This offer is busy. Try again.");
    try {
      switch (o.status) {
        case (#Creating(_)) { ignore await* dDeposit(id, false) };
        case (#Locked(_)) {
          ignore await* dAsk(id, false);
          await* dPayout(id);
        };
        case (#Paid(_)) { await* dPayout(id) };
        case (#Refunding(_)) { await* dRefund(id) };
        case (#Open) { await* dExpire(o, caller) };
        case (_) {};
      };
    } finally { dUnlock(id) };
    dView(id);
  };

  // Public: reads

  public query func defiConfig() : async Types.DefiConfig {
    {
      goldaoLedger = Cfg.GOLDAO_LEDGER;
      icpLedger = Cfg.ICP_LEDGER;
      goldaoFee = Cfg.GOLDAO_FEE;
      icpFee = Cfg.ICP_FEE;
      goldaoMin = Cfg.GOLDAO_MIN;
      goldaoMax = Cfg.GOLDAO_MAX;
      icpMin = Cfg.ICP_MIN;
      icpMax = Cfg.ICP_MAX;
      minExpiryNs = Cfg.MIN_EXPIRY_NS;
      maxExpiryNs = Cfg.MAX_EXPIRY_NS;
      maxActivePerPrincipal = Cfg.MAX_ACTIVE_PER_PRINCIPAL;
      spenderSubaccount = Defi.spenderSub();
      pause = defiState.pause;
      ledgersChecked = defiState.ledgersChecked;
      productionCanister = Cfg.PRODUCTION_CANISTER;
      enforceCanister = Cfg.ENFORCE_CANISTER;
      swapFeeBps = Cfg.SWAP_FEE_BPS;
      treasury = Cfg.TREASURY;
      now = Time.now();
    };
  };

  // Offers that can be bought whole. A page that does not know about parts reads this one, so it
  // never shows a partly sold offer as a whole one.
  public query func defiOpenOffers(side : Types.Side, page : Nat) : async Types.OfferPage {
    Defi.openOffers(defiState, side, Time.now(), page, false);
  };

  // All open offers, partly sold ones included.
  public query func defiBook(side : Types.Side, page : Nat) : async Types.OfferPage {
    Defi.openOffers(defiState, side, Time.now(), page, true);
  };

  public shared query ({ caller }) func defiMyOffers() : async [Types.OfferView] {
    Defi.offersOf(defiState, caller);
  };

  public query func defiRecentTrades() : async [Types.TradeView] {
    defiState.trades.map(Defi.tradeView);
  };

  // Parts the caller bought.
  public shared query ({ caller }) func defiMyFills() : async [Types.TradeView] {
    defiState.trades.filter(func(t) { t.taker == ?caller }).map(Defi.tradeView);
  };

  public query func defiFillStatus(id : Nat, n : Nat) : async Types.FillStatus {
    Defi.fillStatus(defiState, id, n);
  };

  // Recent operations of the desk, oldest first.
  public query func defiActivity() : async [Types.LogEntry] {
    defiState.log;
  };

  public query func defiSummary() : async Types.Summary {
    Defi.summary(defiState, Time.now());
  };

  // Admin

  public shared query ({ caller }) func defiAdminView() : async Result.Result<Types.AdminView, Text> {
    if (not dIsAdmin(caller)) return #err("Not allowed.");
    let all = defiState.offers.values().toArray();
    let needsReview = all.filter(func(o) { switch (o.status) { case (#NeedsReview(_)) true; case (_) false } });
    let pending = all.filter(func(o) { switch (o.status) { case (#Creating(_)) true; case (#Locked(_)) true; case (#Paid(_)) true; case (#Refunding(_)) true; case (_) false } });
    #ok({
      pause = defiState.pause;
      ledgersChecked = defiState.ledgersChecked;
      needsReview = needsReview.map(Defi.offerView);
      pending = pending.map(Defi.offerView);
      events = defiState.events;
    });
  };

  public shared ({ caller }) func defiAdminSetPaused(paused : Bool) : async Result.Result<(), Text> {
    if (not dIsAdmin(caller)) return #err("Not allowed.");
    defiState.pause := if (paused) #admin else #none;
    dEvent(0, #info, "pause", if (paused) "The desk was paused by an admin." else "The desk was resumed by an admin.");
    dLog(0, caller, if (paused) "paused" else "resumed", "Changed by an admin.");
    #ok;
  };

  // Checks symbol and fee of both ledgers against the constants. The desk stays closed until it passes.
  public shared ({ caller }) func defiAdminVerifyLedgers() : async Result.Result<(), Text> {
    if (not dIsAdmin(caller)) return #err("Not allowed.");
    let gSym = await* DefiLedger.symbolOf(Cfg.GOLDAO_LEDGER);
    let gFee = await* DefiLedger.feeOf(Cfg.GOLDAO_LEDGER);
    let iSym = await* DefiLedger.symbolOf(Cfg.ICP_LEDGER);
    let iFee = await* DefiLedger.feeOf(Cfg.ICP_LEDGER);
    let ok = gSym == ?Cfg.GOLDAO_SYMBOL and gFee == ?Cfg.GOLDAO_FEE and iSym == ?Cfg.ICP_SYMBOL and iFee == ?Cfg.ICP_FEE;
    defiState.ledgersChecked := ok;
    if (ok) {
      dEvent(0, #info, "ledgers_ok", "Both ledgers match the expected symbol and fee.");
      #ok;
    } else {
      dEvent(0, #critical, "ledgers_mismatch", "A ledger does not match the expected symbol or fee.");
      #err("A ledger does not match the expected symbol or fee.");
    };
  };

  // Real balance of the escrow account of one offer.
  public shared ({ caller }) func defiAdminEscrowBalance(id : Nat) : async Result.Result<Nat, Text> {
    if (not dIsAdmin(caller)) return #err("Not allowed.");
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return #err("Offer not found.") };
    switch (await* DefiLedger.balanceOf(Defi.ledgerIdOf(Defi.sellAsset(o.side)), { owner = dMe<system>(); subaccount = ?Defi.escrowSub(id) })) {
      case (?b) #ok(b);
      case null #err("The ledger did not answer.");
    };
  };

  // Returns an open offer to its maker. The destination is always the stored maker.
  public shared ({ caller }) func defiAdminRefund(id : Nat) : async Result.Result<Types.StatusView, Text> {
    if (not dIsAdmin(caller)) return #err("Not allowed.");
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return #err("Offer not found.") };
    switch (o.status) {
      case (#Open) {};
      case (_) return #err("Only an open offer can be returned.");
    };
    if (not dTryLock(id)) return #err("This offer is busy. Try again.");
    o.status := #Refunding({ stamp = Defi.stampOf(Time.now()) });
    dLog(id, caller, "admin_refund", "An admin returned the offer to its maker.");
    dEvent(id, #info, "admin_refund", "An admin returned the offer to its maker.");
    try { await* dRefund(id) } finally { dUnlock(id) };
    dView(id);
  };

  // Sends the swap fee of a completed trade to the treasury when it is still in the escrow. The
  // destination is always the fixed treasury and the amount is at most the swap fee of the offer.
  public shared ({ caller }) func defiAdminSendSwapFee(id : Nat) : async Result.Result<(), Text> {
    if (not dIsAdmin(caller)) return #err("Not allowed.");
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return #err("Offer not found.") };
    switch (o.status) {
      case (#Completed(_)) {};
      case (#Cancelled(_)) {};
      case (_) return #err("Only a closed offer pays its swap fee.");
    };
    let c = o.swapHeld;
    if (c <= Defi.feeOf(Defi.sellAsset(o.side))) return #err("This offer has no swap fee to send.");
    if (not dTryLock(id)) return #err("This offer is busy. Try again.");
    try {
      let bal = switch (await* DefiLedger.balanceOf(Defi.ledgerIdOf(Defi.sellAsset(o.side)), { owner = dMe<system>(); subaccount = ?Defi.escrowSub(id) })) {
        case (?b) b;
        case null return #err("The ledger did not answer.");
      };
      if (bal < c) {
        o.swapHeld := 0;
        return #err("The swap fee was already sent.");
      };
      if (await* dSwapFee(o)) #ok else #err("The ledger did not send it. Try again.");
    } finally { dUnlock(id) };
  };

  // Settles an offer that needs review. Funds only go to the accounts already stored in the offer.
  // For the legs of the escrow, its balance decides: the full amount is still there when the leg
  // did not happen, and anything less means it did. Funds sent to the account by others cannot
  // block the decision. For the ask leg the admin passes the block of the payment, which is read
  // from the ledger and must match it exactly, or nothing when there was no payment.
  public shared ({ caller }) func defiAdminResolve(id : Nat, askBlock : ?Nat) : async Result.Result<Types.StatusView, Text> {
    if (not dIsAdmin(caller)) return #err("Not allowed.");
    let o = switch (defiState.offers.get(id)) { case (?o) o; case null return #err("Offer not found.") };
    if (o.maker == caller or Defi.takerOf(o.status) == ?caller) return #err("An admin cannot resolve an offer of their own.");
    if (not dTryLock(id)) return #err("This offer is busy. Try again.");
    var note = "An admin resolved this offer.";
    try {
      let before = o.status;
      let now = Time.now();
      switch (before) {
        case (#NeedsReview(r)) {
          switch (r.leg) {
            case (#ask) {
              switch (askBlock, r.taker) {
                case (?b, ?t) {
                  // The block is read from the ledger: it must be exactly this payment.
                  let part = switch (r.part) { case (?x) x; case null return #err("The offer has no payment to check.") };
                  let asset = Defi.askAsset(o.side);
                  let expected = {
                    from = Icrc.account(t);
                    to = Icrc.account(o.maker);
                    spender = { owner = dMe<system>(); subaccount = ?Defi.spenderSub() };
                    amount = part.ask;
                    memo = Defi.memo(o.id, #ask, part.n);
                  };
                  switch (await* DefiBlocks.check(asset, Defi.ledgerIdOf(asset), b, expected)) {
                    case (#ok) {};
                    case (#mismatch(m)) return #err(m);
                    case (#noAnswer) return #err("The ledger did not answer. Try again.");
                  };
                  if (o.status != before) return #err("The offer changed. Try again.");
                  note := "An admin confirmed the taker payment in block " # b.toText() # ".";
                  o.status := #Paid({ taker = t; askBlock = b; payoutStamp = Defi.stampOf(now); part = Defi.withCurrentSellFee(o, part) });
                  await* dPayout(id);
                };
                case (null, _) {
                  if (Defi.stampOf(now) < r.stamp + Cfg.REOPEN_AFTER_NS) return #err("Too early to reopen this offer.");
                  note := "An admin found no taker payment and opened the offer again.";
                  switch (r.part) { case (?x) Defi.addUnpaid(o, x.n); case null {} };
                  o.status := #Open;
                };
                case (_, null) return #err("The offer has no taker.");
              };
            };
            case (leg) {
              let bal = switch (await* DefiLedger.balanceOf(Defi.ledgerIdOf(Defi.sellAsset(o.side)), { owner = dMe<system>(); subaccount = ?Defi.escrowSub(id) })) {
                case (?b) b;
                case null return #err("The ledger did not answer.");
              };
              if (o.status != before) return #err("The offer changed. Try again.");
              switch (leg) {
                case (#deposit) {
                  // A deposit is all or nothing, so anything below the amount means no deposit. The offer
                  // is only removed once no old call can still reach the ledger.
                  if (bal >= o.sellAmount) o.status := #Open
                  else if (Defi.stampOf(now) < r.stamp + Cfg.REOPEN_AFTER_NS) return #err("Too early to remove this offer.")
                  else defiState.offers.remove(id);
                };
                case (#payout) {
                  switch (r.taker, r.askBlock, r.part) {
                    case (?t, ?ab, ?part) {
                      // The full expected amount is still there only when the payout did not happen.
                      // Dust that someone sent to the escrow account cannot change this decision.
                      if (bal < Defi.expectedEscrow(o)) {
                        await* dDelivered(o, part, t, ab, 0);
                      } else {
                        o.status := #Paid({ taker = t; askBlock = ab; payoutStamp = Defi.stampOf(now); part = Defi.withCurrentSellFee(o, part) });
                        await* dPayout(id);
                      };
                    };
                    case (_) return #err("The offer has no taker.");
                  };
                };
                case (#refund) {
                  if (bal < Defi.expectedEscrow(o)) await* dClosed(o, 0)
                  else {
                    o.status := #Refunding({ stamp = Defi.stampOf(now) });
                    await* dRefund(id);
                  };
                };
                case (#ask) {};
              };
            };
          };
        };
        case (_) return #err("Nothing to resolve.");
      };
      dEvent(id, #info, "resolved", note);
      dLog(id, caller, "resolved", note);
    } finally { dUnlock(id) };
    dView(id);
  };
};

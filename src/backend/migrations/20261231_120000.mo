import Map "mo:core/Map";
import Array "mo:core/Array";

// Partial purchases: each offer keeps how much was sold and the swap fee held, each payment in
// progress keeps its amounts and ledger fees, and each trade keeps its part number and buyer.
module {
  type Side = { #sellGoldao; #sellIcp };
  type Leg = { #deposit; #ask; #payout; #refund };
  type Part = { n : Nat; sell : Nat; ask : Nat; swap : Nat; askFee : Nat; sellFee : Nat };
  type PauseReason = { #none; #admin; #badFee };
  type EventLevel = { #info; #warning; #critical };
  type Event = { at : Int; offerId : Nat; level : EventLevel; code : Text; text : Text };
  type LogEntry = { at : Int; offerId : Nat; by : Principal; code : Text; text : Text };

  type OldStatus = {
    #Creating : { stamp : Nat64 };
    #Open;
    #Locked : { taker : Principal; at : Int; stamp : Nat64 };
    #Paid : { taker : Principal; askBlock : Nat; payoutStamp : Nat64 };
    #Refunding : { stamp : Nat64 };
    #Completed : { taker : Principal; askBlock : Nat; payoutBlock : Nat; at : Int };
    #Cancelled : { at : Int; refundBlock : Nat };
    #NeedsReview : { leg : Leg; taker : ?Principal; askBlock : ?Nat; stamp : Nat64 };
  };
  type OldOffer = {
    id : Nat;
    maker : Principal;
    side : Side;
    sellAmount : Nat;
    askAmount : Nat;
    createdAt : Int;
    expiresAt : Int;
    var status : OldStatus;
    var acceptAfter : Int;
  };
  type OldTrade = { offerId : Nat; at : Int; side : Side; goldao : Nat; icp : Nat; askBlock : Nat; payoutBlock : Nat };
  type OldState = {
    var nextId : Nat;
    var pause : PauseReason;
    var ledgersChecked : Bool;
    offers : Map.Map<Nat, OldOffer>;
    var trades : [OldTrade];
    var events : [Event];
    var log : [LogEntry];
  };

  type NewStatus = {
    #Creating : { stamp : Nat64 };
    #Open;
    #Locked : { taker : Principal; at : Int; stamp : Nat64; part : Part };
    #Paid : { taker : Principal; askBlock : Nat; payoutStamp : Nat64; part : Part };
    #Refunding : { stamp : Nat64 };
    #Completed : { taker : Principal; askBlock : Nat; payoutBlock : Nat; at : Int };
    #Cancelled : { at : Int; refundBlock : Nat };
    #NeedsReview : { leg : Leg; taker : ?Principal; askBlock : ?Nat; stamp : Nat64; part : ?Part };
  };
  type NewOffer = {
    id : Nat;
    maker : Principal;
    side : Side;
    sellAmount : Nat;
    askAmount : Nat;
    createdAt : Int;
    expiresAt : Int;
    var status : NewStatus;
    var acceptAfter : Int;
    var filled : Nat;
    var fills : Nat;
    var swapHeld : Nat;
    var unpaid : [Nat];
  };
  type NewTrade = { offerId : Nat; at : Int; side : Side; goldao : Nat; icp : Nat; askBlock : Nat; payoutBlock : Nat; n : Nat; taker : ?Principal };
  type NewState = {
    var nextId : Nat;
    var pause : PauseReason;
    var ledgersChecked : Bool;
    offers : Map.Map<Nat, NewOffer>;
    var trades : [NewTrade];
    var events : [Event];
    var log : [LogEntry];
  };

  // Ledger fees and swap rate as they were before parts existed, written here so a later change of
  // constants cannot change this step.
  func oldSellFee(o : OldOffer) : Nat {
    switch (o.side) { case (#sellGoldao) 1_000_000_000; case (#sellIcp) 10_000 };
  };

  func oldAskFee(o : OldOffer) : Nat {
    switch (o.side) { case (#sellGoldao) 10_000; case (#sellIcp) 1_000_000_000 };
  };

  // The swap fee of a whole offer as it was charged before parts existed.
  func oldSwapFee(o : OldOffer) : Nat {
    let fee = oldSellFee(o);
    let c = o.sellAmount * 50 / 10_000;
    if (c > fee) c else 0;
  };

  func wholePart(o : OldOffer) : Part {
    { n = 0; sell = o.sellAmount; ask = o.askAmount; swap = oldSwapFee(o); askFee = oldAskFee(o); sellFee = oldSellFee(o) };
  };

  func offer(o : OldOffer, events : [Event], log : [LogEntry]) : NewOffer {
    var filled = 0;
    var swapHeld = 0;
    let status : NewStatus = switch (o.status) {
      case (#Creating(d)) #Creating(d);
      case (#Open) #Open;
      case (#Locked(d)) #Locked({ taker = d.taker; at = d.at; stamp = d.stamp; part = wholePart(o) });
      case (#Paid(d)) #Paid({ taker = d.taker; askBlock = d.askBlock; payoutStamp = d.payoutStamp; part = wholePart(o) });
      case (#Refunding(d)) #Refunding(d);
      case (#Completed(d)) {
        filled := o.sellAmount;
        // Only a fee reported as not sent, with no later record of being sent, is still held.
        let pending = events.any(
          func(e) {
            e.offerId == o.id and (e.code == "swap_fee_pending" or (e.code == "bad_fee" and e.text == "The ledger rejected the fee on the swap fee leg. The desk is paused."));
          }
        );
        let sent = log.any(func(l) { l.offerId == o.id and l.code == "swap_fee" });
        if (pending and not sent) swapHeld := oldSwapFee(o);
        #Completed(d);
      };
      case (#Cancelled(d)) #Cancelled(d);
      case (#NeedsReview(d)) {
        let part : ?Part = switch (d.leg) { case (#ask) ?wholePart(o); case (#payout) ?wholePart(o); case (_) null };
        #NeedsReview({ leg = d.leg; taker = d.taker; askBlock = d.askBlock; stamp = d.stamp; part });
      };
    };
    {
      id = o.id;
      maker = o.maker;
      side = o.side;
      sellAmount = o.sellAmount;
      askAmount = o.askAmount;
      createdAt = o.createdAt;
      expiresAt = o.expiresAt;
      var status = status;
      var acceptAfter = o.acceptAfter;
      var filled = filled;
      var fills = 0;
      var swapHeld = swapHeld;
      var unpaid = [];
    };
  };

  public func migration(old : { defiState : OldState }) : { defiState : NewState } {
    let s = old.defiState;
    let offers = Map.empty<Nat, NewOffer>();
    for ((id, o) in s.offers.entries()) { offers.add(id, offer(o, s.events, s.log)) };
    {
      defiState = {
        var nextId = s.nextId;
        var pause = s.pause;
        var ledgersChecked = s.ledgersChecked;
        offers;
        var trades = Array.tabulate<NewTrade>(
          s.trades.size(),
          func(i) {
            let t = s.trades[i];
            // The buyer of a whole offer is known while the offer is still on record.
            let taker : ?Principal = switch (s.offers.get(t.offerId)) {
              case (?o) { switch (o.status) { case (#Completed(d)) ?d.taker; case (_) null } };
              case null null;
            };
            { offerId = t.offerId; at = t.at; side = t.side; goldao = t.goldao; icp = t.icp; askBlock = t.askBlock; payoutBlock = t.payoutBlock; n = 0; taker };
          },
        );
        var events = s.events;
        var log = s.log;
      };
    };
  };
};

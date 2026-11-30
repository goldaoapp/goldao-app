import Map "mo:core/Map";
import List "mo:core/List";
import Set "mo:core/Set";

// Adds the DeFi desk state. It starts empty, so nothing changes for the data already stored.
module {
  public type OldUserRole = { #admin; #user; #guest };

  public type OldAccessControlState = {
    var adminAssigned : Bool;
    userRoles : Map.Map<Principal, OldUserRole>;
  };

  public type OldTreasurySnapshot = {
    date       : Text;
    icp_amount : Float;
    icp_usd    : Float;
    ogy_amount : Float;
    ogy_usd    : Float;
    wtn_amount : Float;
    wtn_usd    : Float;
    total_usd  : Float;
    timestamp  : Nat64;
  };

  public type OldExcavation = {
    tournament : Nat;
    stake : Nat;
    picks : Nat;
    diamonds : Nat;
    jackpotWon : Nat;
    held : Nat;
    heldMini : Nat;
    busy : Bool;
    token : Nat;
    busyAt : Int;
  };

  public type OldTournamentStats = {
    excavations : Nat;
    staked : Nat;
    returned : Nat;
    jackpotWon : Nat;
    jackpots : Nat;
    minis : Nat;
    miniWon : Nat;
    collapses : Nat;
    deepest : Nat;
  };

  public type OldPastStats = {
    excavations : Nat;
    staked : Nat;
    returned : Nat;
    jackpotWon : Nat;
    top10Prize : Nat;
  };

  public type OldPayout = {
    id : Nat;
    tournament : Nat;
    to : Principal;
    amount : Nat;
    paid : Bool;
    stamp : Nat64;
    txId : ?Nat;
    paidAt : Int;
    uncertain : Bool;
  };

  public type OldPendingLoad = { amount : Nat; stamp : Nat64 };

  public type OldPendingWithdrawal = { amount : Nat; stamp : Nat64 };

  public type OldTransferKind = {
    #loaded;
    #loadUnanswered;
    #loadForgotten;
    #withdrawn;
    #withdrawUnanswered;
    #withdrawSettled;
    #withdrawRefunded;
  };

  public type OldTransferEntry = {
    id : Nat;
    at : Int;
    kind : OldTransferKind;
    player : Principal;
    amount : Nat;
    txId : ?Nat;
  };

  public type OldJackpotWin = {
    tournament : Nat;
    player : Principal;
    amount : Nat;
    stake : Nat;
    at : Int;
  };

  public type OldPlayerTournamentResult = {
    tournament : Nat;
    stats : OldPastStats;
    credit : Nat;
    payout : Nat;
  };

  public type OldTournamentSummary = {
    tournament : Nat;
    players : Nat;
    excavations : Nat;
    staked : Nat;
    returned : Nat;
    jackpots : Nat;
    jackpotPaid : Nat;
    minis : Nat;
    miniPaid : Nat;
    payoutTotal : Nat;
    forfeited : Nat;
    closedAt : Int;
  };

  public type OldTopPrize = {
    tournament : Nat;
    rank : Nat;
    player : Principal;
    volume : Nat;
    prize : Nat;
  };

  public type OldGameState = {
    var tournament : Nat;
    var endsAt : Int;
    var durationDays : Nat;
    var bank : Nat;
    var owed : Nat;
    var pool : Nat;
    var reserve : Nat;
    var cycles : Nat;
    var burned : Nat;
    var realLedger : Bool;
    var bankAccount : ?Principal;
    var selfId : ?Principal;
    var seq : Nat;
    var movSeq : Nat;
    var payingSince : Int;
    var nextPayoutId : Nat;
    credits : Map.Map<Principal, Nat>;
    open : Map.Map<Principal, OldExcavation>;
    stats : Map.Map<Principal, OldTournamentStats>;
    history : Map.Map<Principal, List.List<OldPlayerTournamentResult>>;
    tournaments : List.List<OldTournamentSummary>;
    payouts : Map.Map<Nat, OldPayout>;
    var jackpots : [OldJackpotWin];
    var halted : Bool;
    var haltCode : Nat;
    var haltedAt : Int;
    var ledgerFails : Nat;
    var top10 : Nat;
    var lastTop10 : [OldTopPrize];
    best : Map.Map<Principal, Nat>;
    loaded : Set.Set<Principal>;
    securityLog : Map.Map<Nat, [OldSecurityEvent]>;
    var fundSamples : [Int];
    pendingLoads : Map.Map<Principal, OldPendingLoad>;
    var saturations : Nat;
    pendingWithdrawals : Map.Map<Principal, OldPendingWithdrawal>;
    var transferLog : [OldTransferEntry];
  };

  public type OldSecurityLevel = { #info; #warning; #critical };

  public type OldSecurityEvent = {
    at : Int;
    lastAt : Int;
    level : OldSecurityLevel;
    code : Text;
    title : Text;
    description : Text;
    count : Nat;
  };

  public type NewUserRole = { #admin; #user; #guest };

  public type NewAccessControlState = {
    var adminAssigned : Bool;
    userRoles : Map.Map<Principal, NewUserRole>;
  };

  public type NewTreasurySnapshot = {
    date       : Text;
    icp_amount : Float;
    icp_usd    : Float;
    ogy_amount : Float;
    ogy_usd    : Float;
    wtn_amount : Float;
    wtn_usd    : Float;
    total_usd  : Float;
    timestamp  : Nat64;
  };

  public type NewExcavation = {
    tournament : Nat;
    stake : Nat;
    picks : Nat;
    diamonds : Nat;
    jackpotWon : Nat;
    held : Nat;
    heldMini : Nat;
    busy : Bool;
    token : Nat;
    busyAt : Int;
  };

  public type NewTournamentStats = {
    excavations : Nat;
    staked : Nat;
    returned : Nat;
    jackpotWon : Nat;
    jackpots : Nat;
    minis : Nat;
    miniWon : Nat;
    collapses : Nat;
    deepest : Nat;
  };

  public type NewPastStats = {
    excavations : Nat;
    staked : Nat;
    returned : Nat;
    jackpotWon : Nat;
    top10Prize : Nat;
  };

  public type NewPayout = {
    id : Nat;
    tournament : Nat;
    to : Principal;
    amount : Nat;
    paid : Bool;
    stamp : Nat64;
    txId : ?Nat;
    paidAt : Int;
    uncertain : Bool;
  };

  public type NewPendingLoad = { amount : Nat; stamp : Nat64 };

  public type NewPendingWithdrawal = { amount : Nat; stamp : Nat64 };

  public type NewTransferKind = {
    #loaded;
    #loadUnanswered;
    #loadForgotten;
    #withdrawn;
    #withdrawUnanswered;
    #withdrawSettled;
    #withdrawRefunded;
  };

  public type NewTransferEntry = {
    id : Nat;
    at : Int;
    kind : NewTransferKind;
    player : Principal;
    amount : Nat;
    txId : ?Nat;
  };

  public type NewJackpotWin = {
    tournament : Nat;
    player : Principal;
    amount : Nat;
    stake : Nat;
    at : Int;
  };

  public type NewPlayerTournamentResult = {
    tournament : Nat;
    stats : NewPastStats;
    credit : Nat;
    payout : Nat;
  };

  public type NewTournamentSummary = {
    tournament : Nat;
    players : Nat;
    excavations : Nat;
    staked : Nat;
    returned : Nat;
    jackpots : Nat;
    jackpotPaid : Nat;
    minis : Nat;
    miniPaid : Nat;
    payoutTotal : Nat;
    forfeited : Nat;
    closedAt : Int;
  };

  public type NewTopPrize = {
    tournament : Nat;
    rank : Nat;
    player : Principal;
    volume : Nat;
    prize : Nat;
  };

  public type NewGameState = {
    var tournament : Nat;
    var endsAt : Int;
    var durationDays : Nat;
    var bank : Nat;
    var owed : Nat;
    var pool : Nat;
    var reserve : Nat;
    var cycles : Nat;
    var burned : Nat;
    var realLedger : Bool;
    var bankAccount : ?Principal;
    var selfId : ?Principal;
    var seq : Nat;
    var movSeq : Nat;
    var payingSince : Int;
    var nextPayoutId : Nat;
    credits : Map.Map<Principal, Nat>;
    open : Map.Map<Principal, NewExcavation>;
    stats : Map.Map<Principal, NewTournamentStats>;
    history : Map.Map<Principal, List.List<NewPlayerTournamentResult>>;
    tournaments : List.List<NewTournamentSummary>;
    payouts : Map.Map<Nat, NewPayout>;
    var jackpots : [NewJackpotWin];
    var halted : Bool;
    var haltCode : Nat;
    var haltedAt : Int;
    var ledgerFails : Nat;
    var top10 : Nat;
    var lastTop10 : [NewTopPrize];
    best : Map.Map<Principal, Nat>;
    loaded : Set.Set<Principal>;
    securityLog : Map.Map<Nat, [NewSecurityEvent]>;
    var fundSamples : [Int];
    pendingLoads : Map.Map<Principal, NewPendingLoad>;
    var saturations : Nat;
    pendingWithdrawals : Map.Map<Principal, NewPendingWithdrawal>;
    var transferLog : [NewTransferEntry];
  };

  public type NewSecurityLevel = { #info; #warning; #critical };

  public type NewSecurityEvent = {
    at : Int;
    lastAt : Int;
    level : NewSecurityLevel;
    code : Text;
    title : Text;
    description : Text;
    count : Nat;
  };

  public type NewDefiAsset = { #goldao; #icp };
  public type NewDefiSide = { #sellGoldao; #sellIcp };
  public type NewDefiLeg = { #deposit; #ask; #payout; #refund };

  public type NewDefiStatus = {
    #Creating : { stamp : Nat64 };
    #Open;
    #Locked : { taker : Principal; at : Int; stamp : Nat64 };
    #Paid : { taker : Principal; askBlock : Nat; payoutStamp : Nat64 };
    #Refunding : { stamp : Nat64 };
    #Completed : { taker : Principal; askBlock : Nat; payoutBlock : Nat; at : Int };
    #Cancelled : { at : Int; refundBlock : Nat };
    #NeedsReview : { leg : NewDefiLeg; taker : ?Principal; askBlock : ?Nat; stamp : Nat64 };
  };

  public type NewDefiOffer = {
    id : Nat;
    maker : Principal;
    side : NewDefiSide;
    sellAmount : Nat;
    askAmount : Nat;
    createdAt : Int;
    expiresAt : Int;
    var status : NewDefiStatus;
    var acceptAfter : Int;
  };

  public type NewDefiTrade = {
    offerId : Nat;
    at : Int;
    side : NewDefiSide;
    goldao : Nat;
    icp : Nat;
    askBlock : Nat;
    payoutBlock : Nat;
  };

  public type NewDefiPauseReason = { #none; #admin; #badFee };
  public type NewDefiEventLevel = { #info; #warning; #critical };

  public type NewDefiEvent = {
    at : Int;
    offerId : Nat;
    level : NewDefiEventLevel;
    code : Text;
    text : Text;
  };

  public type NewDefiLogEntry = {
    at : Int;
    offerId : Nat;
    by : Principal;
    code : Text;
    text : Text;
  };

  public type NewDefiState = {
    var nextId : Nat;
    var pause : NewDefiPauseReason;
    var ledgersChecked : Bool;
    offers : Map.Map<Nat, NewDefiOffer>;
    var trades : [NewDefiTrade];
    var events : [NewDefiEvent];
    var log : [NewDefiLogEntry];
  };

  public type OldActor = {
    accessControlState : OldAccessControlState;
    treasurySnapshots  : Map.Map<Text, OldTreasurySnapshot>;
    gameState          : OldGameState;
  };

  public type NewActor = {
    accessControlState : NewAccessControlState;
    treasurySnapshots  : Map.Map<Text, NewTreasurySnapshot>;
    gameState          : NewGameState;
    defiState          : NewDefiState;
  };

  public func migration(old : OldActor) : NewActor {
    {
      accessControlState = old.accessControlState;
      treasurySnapshots = old.treasurySnapshots;
      gameState = old.gameState;
      defiState = {
        var nextId = 1;
        var pause = #none;
        var ledgersChecked = false;
        offers = Map.empty<Nat, NewDefiOffer>();
        var trades = [];
        var events = [];
        var log = [];
      };
    };
  };
};

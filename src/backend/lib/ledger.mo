import Principal "mo:core/Principal";
import Icrc "icrc";

module {
  // The one switch that decides which ledger the game uses.
  //   #test: the GOLDAO TEST token (no value), with the test faucet available.
  //   #production: the real GOLDAO. The test faucet refuses to run.
  // To move between them, change this single line, deploy a new version and follow
  // "Switching ledger" in the admin panel (the game must be empty: the switch erases game data).
  public type Mode = { #test; #production };
  public let MODE : Mode = #test;

  public let GOLDAO_LEDGER_PRODUCTION : Text = "tyyy3-4aaaa-aaaaq-aab7a-cai";
  public let GOLDAO_LEDGER_TEST : Text = "q4yq5-miaaa-aaaaj-qsjca-cai";

  // Symbol the real GOLDAO ledger reports. With MODE = #production the game refuses to connect
  // to a ledger that reports anything else.
  public let PRODUCTION_SYMBOL : Text = "GOLDAO";

  // A function, not a constant: a switch is not allowed at module level.
  public func ledgerId() : Text {
    switch (MODE) {
      case (#test) GOLDAO_LEDGER_TEST;
      case (#production) GOLDAO_LEDGER_PRODUCTION;
    };
  };

  // The ICRC types live in lib/icrc.mo. These aliases keep the game code unchanged.
  public type Account = Icrc.Account;
  public type TransferFromArgs = Icrc.TransferFromArgs;
  public type TransferFromError = Icrc.TransferFromError;
  public type TransferFromResult = Icrc.TransferFromResult;
  public type Allowance = Icrc.Allowance;
  public type TransferArgs = Icrc.TransferArgs;
  public type TransferError = Icrc.TransferError;
  public type TransferResult = Icrc.TransferResult;
  public type Ledger = Icrc.Ledger;

  public func ledger() : Ledger { actor (ledgerId()) : Ledger };

  public func account(p : Principal) : Account { Icrc.account(p) };
};

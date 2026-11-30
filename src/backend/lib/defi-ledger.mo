import Icrc "icrc";

// Ledger calls of the DeFi desk. A null answer means the call ended without a reply, so the
// transfer may or may not have been executed.
module {
  public func ledgerAt(id : Text) : Icrc.Ledger {
    actor (id) : Icrc.Ledger;
  };

  public func transferFrom(ledgerId : Text, args : Icrc.TransferFromArgs) : async ?Icrc.TransferFromResult {
    try { ?(await ledgerAt(ledgerId).icrc2_transfer_from(args)) } catch (_) { null };
  };

  public func transfer(ledgerId : Text, args : Icrc.TransferArgs) : async ?Icrc.TransferResult {
    try { ?(await ledgerAt(ledgerId).icrc1_transfer(args)) } catch (_) { null };
  };

  public func balanceOf(ledgerId : Text, account : Icrc.Account) : async ?Nat {
    try { ?(await ledgerAt(ledgerId).icrc1_balance_of(account)) } catch (_) { null };
  };

  public func allowanceOf(ledgerId : Text, owner : Icrc.Account, spender : Icrc.Account) : async ?Icrc.Allowance {
    try { ?(await ledgerAt(ledgerId).icrc2_allowance({ account = owner; spender })) } catch (_) { null };
  };

  public func symbolOf(ledgerId : Text) : async ?Text {
    try { ?(await ledgerAt(ledgerId).icrc1_symbol()) } catch (_) { null };
  };

  public func feeOf(ledgerId : Text) : async ?Nat {
    try { ?(await ledgerAt(ledgerId).icrc1_fee()) } catch (_) { null };
  };
};

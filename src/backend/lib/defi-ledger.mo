import Icrc "icrc";
import Error "mo:core/Error";

// Ledger calls of the DeFi desk. A null answer means the call ended without a reply, so the
// transfer may or may not have been executed.
module {
  // True when the call could not even be sent, so the ledger never saw it.
  func notSent(e : Error.Error) : Bool {
    switch (e.code()) { case (#call_error(_)) true; case (_) false };
  };
  public func ledgerAt(id : Text) : Icrc.Ledger {
    actor (id) : Icrc.Ledger;
  };

  public func transferFrom(ledgerId : Text, args : Icrc.TransferFromArgs) : async* ?Icrc.TransferFromResult {
    try { ?(await ledgerAt(ledgerId).icrc2_transfer_from(args)) } catch (e) { if (notSent(e)) ?#Err(#TemporarilyUnavailable) else null };
  };

  public func transfer(ledgerId : Text, args : Icrc.TransferArgs) : async* ?Icrc.TransferResult {
    try { ?(await ledgerAt(ledgerId).icrc1_transfer(args)) } catch (e) { if (notSent(e)) ?#Err(#TemporarilyUnavailable) else null };
  };

  public func balanceOf(ledgerId : Text, account : Icrc.Account) : async* ?Nat {
    try { ?(await ledgerAt(ledgerId).icrc1_balance_of(account)) } catch (_) { null };
  };

  public func allowanceOf(ledgerId : Text, owner : Icrc.Account, spender : Icrc.Account) : async* ?Icrc.Allowance {
    try { ?(await ledgerAt(ledgerId).icrc2_allowance({ account = owner; spender })) } catch (_) { null };
  };

  public func symbolOf(ledgerId : Text) : async* ?Text {
    try { ?(await ledgerAt(ledgerId).icrc1_symbol()) } catch (_) { null };
  };

  public func feeOf(ledgerId : Text) : async* ?Nat {
    try { ?(await ledgerAt(ledgerId).icrc1_fee()) } catch (_) { null };
  };
};

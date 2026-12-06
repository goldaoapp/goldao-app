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

  // The balance of an account and its authorization for a spender, asked at the same time. Null when
  // either of them did not answer.
  public func balanceAndAllowance(ledgerId : Text, owner : Icrc.Account, spender : Icrc.Account) : async* ?(Nat, Icrc.Allowance) {
    try {
      let ledger = ledgerAt(ledgerId);
      let balance = ledger.icrc1_balance_of(owner);
      let allowance = ledger.icrc2_allowance({ account = owner; spender });
      ?(await balance, await allowance);
    } catch (_) { null };
  };

  // Balance and authorization of an account at one ledger and the fee of another ledger, asked at the
  // same time. Null when any of them did not answer.
  public func balanceAllowanceAndFee(ledgerId : Text, owner : Icrc.Account, spender : Icrc.Account, feeLedgerId : Text) : async* ?(Nat, Icrc.Allowance, Nat) {
    try {
      let ledger = ledgerAt(ledgerId);
      let balance = ledger.icrc1_balance_of(owner);
      let allowance = ledger.icrc2_allowance({ account = owner; spender });
      let fee = ledgerAt(feeLedgerId).icrc1_fee();
      ?(await balance, await allowance, await fee);
    } catch (_) { null };
  };

  public func symbolOf(ledgerId : Text) : async* ?Text {
    try { ?(await ledgerAt(ledgerId).icrc1_symbol()) } catch (_) { null };
  };

  public func feeOf(ledgerId : Text) : async* ?Nat {
    try { ?(await ledgerAt(ledgerId).icrc1_fee()) } catch (_) { null };
  };
};

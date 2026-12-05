import Icrc "icrc";
import Array "mo:core/Array";
import Nat64 "mo:core/Nat64";
import Principal "mo:core/Principal";
import Types "../types/defi";

// Reads one transfer from a ledger block, so a payment an admin reports can be checked on the
// ledger itself before any funds move. GOLDAO is an ICRC ledger read with get_transactions; ICP is
// read with query_blocks, and its accounts are account identifiers computed by the ledger itself.
// Archived blocks are read through the archive callback the ledger returns.
module {
  public type Asset = Types.Asset;

  // A payment as it must appear in the block.
  public type Expected = {
    from : Icrc.Account;
    to : Icrc.Account;
    spender : Icrc.Account;
    amount : Nat;
    memo : Blob;
  };

  public type Result = { #ok; #mismatch : Text; #noAnswer };

  // ICRC ledger. Only the fields read here are declared; the rest of each record is ignored.
  type TxRequest = { start : Nat; length : Nat };
  type IcrcTransfer = { from : Icrc.Account; to : Icrc.Account; amount : Nat; memo : ?Blob; spender : ?Icrc.Account };
  type IcrcTx = { transfer : ?IcrcTransfer };
  type TxRange = { transactions : [IcrcTx] };
  type TxResponse = {
    first_index : Nat;
    transactions : [IcrcTx];
    archived_transactions : [{ start : Nat; length : Nat; callback : shared query TxRequest -> async TxRange }];
  };
  type IcrcLedger = actor { get_transactions : shared query TxRequest -> async TxResponse };

  // ICP ledger. An operation of another kind than a transfer is read as null.
  type Tokens = { e8s : Nat64 };
  type IcpOperation = { #Transfer : { from : Blob; to : Blob; amount : Tokens; spender : ?Blob } };
  type IcpBlock = { transaction : { icrc1_memo : ?Blob; operation : ?IcpOperation } };
  type BlocksArgs = { start : Nat64; length : Nat64 };
  type ArchiveResult = { #Ok : { blocks : [IcpBlock] }; #Err : Any };
  type BlocksResponse = {
    first_block_index : Nat64;
    blocks : [IcpBlock];
    archived_blocks : [{ start : Nat64; length : Nat64; callback : shared query BlocksArgs -> async ArchiveResult }];
  };
  type IcpLedger = actor {
    query_blocks : shared query BlocksArgs -> async BlocksResponse;
    account_identifier : shared query Icrc.Account -> async Blob;
  };

  // One form for both ledgers: an ICRC account as its owner and its 32-byte subaccount, an ICP
  // account as its account identifier.
  type Found = { from : Blob; to : Blob; spender : ?Blob; amount : Nat; memo : ?Blob };

  func accountKey(a : Icrc.Account) : Blob {
    let sub : [Nat8] = switch (a.subaccount) { case (?s) s.toArray(); case null Array.repeat<Nat8>(0, 32) };
    a.owner.toBlob().toArray().concat(sub).toBlob();
  };

  func readIcrc(ledgerId : Text, index : Nat) : async* ?(?Found) {
    let ledger = actor (ledgerId) : IcrcLedger;
    let r = try { await ledger.get_transactions({ start = index; length = 1 }) } catch (_) { return null };
    var txs = r.transactions;
    if (not (txs.size() > 0 and r.first_index == index)) {
      txs := [];
      for (a in r.archived_transactions.values()) {
        if (a.start <= index and index < a.start + a.length) {
          txs := try { (await a.callback({ start = index; length = 1 })).transactions } catch (_) { return null };
        };
      };
    };
    if (txs.size() == 0) return ?null;
    switch (txs[0].transfer) {
      case null ?null;
      case (?t) ??{
        from = accountKey(t.from);
        to = accountKey(t.to);
        spender = switch (t.spender) { case (?s) ?accountKey(s); case null null };
        amount = t.amount;
        memo = t.memo;
      };
    };
  };

  func readIcp(ledgerId : Text, index : Nat) : async* ?(?Found) {
    if (index >= 18_446_744_073_709_551_616) return ?null;
    let at = index.toNat64();
    let ledger = actor (ledgerId) : IcpLedger;
    let r = try { await ledger.query_blocks({ start = at; length = 1 }) } catch (_) { return null };
    var blocks = r.blocks;
    if (not (blocks.size() > 0 and r.first_block_index == at)) {
      blocks := [];
      for (a in r.archived_blocks.values()) {
        if (a.start <= at and at < a.start + a.length) {
          let res = try { await a.callback({ start = at; length = 1 }) } catch (_) { return null };
          switch (res) { case (#Ok(b)) blocks := b.blocks; case (#Err(_)) return null };
        };
      };
    };
    if (blocks.size() == 0) return ?null;
    let b = blocks[0];
    switch (b.transaction.operation) {
      case (?#Transfer(t)) ??{ from = t.from; to = t.to; spender = t.spender; amount = t.amount.e8s.toNat(); memo = b.transaction.icrc1_memo };
      case null ?null;
    };
  };

  // The accounts of the expected payment in the form the block uses.
  func expectedKeys(asset : Asset, ledgerId : Text, e : Expected) : async* ?(Blob, Blob, Blob) {
    switch (asset) {
      case (#goldao) ?(accountKey(e.from), accountKey(e.to), accountKey(e.spender));
      case (#icp) {
        let ledger = actor (ledgerId) : IcpLedger;
        try {
          let f = ledger.account_identifier(e.from);
          let t = ledger.account_identifier(e.to);
          let s = ledger.account_identifier(e.spender);
          ?(await f, await t, await s);
        } catch (_) { null };
      };
    };
  };

  // Whether block `index` of the ledger holds exactly the expected payment.
  public func check(asset : Asset, ledgerId : Text, index : Nat, e : Expected) : async* Result {
    let read = switch (asset) {
      case (#goldao) await* readIcrc(ledgerId, index);
      case (#icp) await* readIcp(ledgerId, index);
    };
    let found = switch (read) {
      case null return #noAnswer;
      case (?null) return #mismatch("There is no transfer in this block.");
      case (??f) f;
    };
    let (from, to, spender) = switch (await* expectedKeys(asset, ledgerId, e)) {
      case null return #noAnswer;
      case (?k) k;
    };
    if (found.from != from) return #mismatch("The block is not a payment from the taker.");
    if (found.to != to) return #mismatch("The block is not a payment to the maker.");
    if (found.amount != e.amount) return #mismatch("The amount in the block is not the amount asked.");
    if (found.spender != ?spender) return #mismatch("The block was not taken by the desk.");
    if (found.memo != ?e.memo) return #mismatch("The memo in the block is not the one of this offer.");
    #ok;
  };
};

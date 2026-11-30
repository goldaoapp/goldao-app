import Principal "mo:core/Principal";

// Admin list shared by every module of the backend. It has no dependency on any module.
module {
  // Principals that are always admin. Paste Internet Identity principals here before deploying.
  public let BOOTSTRAP_ADMINS : [Text] = [
  "o4k5k-q4hdh-hmf4x-qnqbw-m53ao-c4u6t-6vyft-ejkie-iepjy-ziitc-3ae",
  "nxdvu-ipwv3-xgadl-ws3fw-ply6m-vf5st-nd5mq-4hv5c-nzvgc-o6swr-oae",
  ];

  public func isBootstrapAdmin(p : Principal) : Bool {
    let t = Principal.toText(p);
    for (a in BOOTSTRAP_ADMINS.values()) {
      if (a == t) return true;
    };
    false;
  };
};

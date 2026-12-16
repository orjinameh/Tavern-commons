// Tavern Commons village: configuration.
// Edit these values after you deploy. Nothing here is secret.
window.COMMONS_CONFIG = {
  // Gno.land RPC endpoint used for read-only queries (vm/qrender).
  rpc: "https://rpc.onyx.testnets.gno.land:443",
  // Chain ID, shown in the "how to enter" snippets.
  chainId: "onyx-1",
  // Realm path of your deployed commons realm (rewrite the namespace).
  commonsPath: "gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/commons",
  // Realm path of your deployed Propforge realm. The village reads every
  // building, prop and gnome model from here (falls back to models.seed.json).
  propforgePath: "gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/propforge",
  // Web gateway used for "open on gnoweb" links.
  gnoweb: "https://onyx.testnets.gno.land",
  // "auto": try the RPC, then rooms.json, then built-in demo rooms.
  // "demo": always use the demo rooms. "live": RPC only.
  mode: "auto",
};

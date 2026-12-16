#!/usr/bin/env python3
"""Read-only: confirm transactions on a Gno.land RPC. No keys, nothing is sent.

  python3 scripts/verify-tx.py [rpc] HASH_BASE64 [HASH_BASE64 ...]

Prints the block height, success flag and the called function of each hash.
"""
import base64, json, sys, urllib.request

args = sys.argv[1:]
rpc = "https://rpc.onyx.testnets.gno.land:443"
if args and args[0].startswith("http"):
    rpc, args = args[0], args[1:]
for h in args:
    hx = base64.b64decode(h).hex()
    try:
        with urllib.request.urlopen(f"{rpc}/tx?hash=0x{hx}", timeout=20) as r:
            j = json.load(r)["result"]
        res = j.get("tx_result", {})
        ok = res.get("ResponseBase", {}).get("Error") is None
        tx = base64.b64decode(j["tx"])
        txt = tx.decode("latin1")
        fn = ""
        for name in ("ClaimDefault", "Join", "Register", "CheckIn", "Enter", "Remove", "Post", "ClaimReward", "AddPackage", "addpkg"):
            if name in txt:
                fn = name
                break
        print(f"{h}  height={j['height']}  ok={ok}  {fn}")
    except Exception as e:  # keep going for the rest
        print(f"{h}  ERROR {e}")

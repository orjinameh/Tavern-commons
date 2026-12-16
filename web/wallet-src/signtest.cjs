// Signing test for wallet.js, run in a browser-like sandbox (no Buffer, no process).
// Uses a THROWAWAY key kept in ~/.tc_testkey (outside the repo). Fund its address
// with a few testnet GNOT, then run:  node signtest.cjs
const vm = require('vm'), fs = require('fs');
const KEYFILE = require("os").homedir() + "/.tc_testkey";
const w = {};
const ctx = { window: w, self: w, crypto: require('crypto').webcrypto, TextEncoder, TextDecoder, atob, btoa, fetch, URL, setTimeout, clearTimeout, console, navigator: { userAgent: 'x' }, location: { href: 'http://x/' } };
w.window = w; w.crypto = ctx.crypto; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../wallet.js', 'utf8'), ctx);
const RPC = 'https://rpc.onyx.testnets.gno.land:443';
const NS = 'g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q';
(async () => {
  const T = ctx.window.TCWallet;
  if (!fs.existsSync(KEYFILE)) fs.writeFileSync(KEYFILE, T.newMnemonic(), { mode: 0o600 });
  const addr = await T.open(fs.readFileSync(KEYFILE, 'utf8').trim(), RPC);
  const bal = await T.balance(RPC);
  console.log('test key address:', addr, ' balance (ugnot):', bal);
  if (!bal) { console.log('Unfunded. Send ~3 GNOT to the address above, then run again.'); return; }
  const steps = [
    ['Claim pass', `gno.land/r/${NS}/propforge`, 'ClaimDefault', []],
    ['Check in', `gno.land/r/${NS}/tavern2`, 'CheckIn', []],
    ['Post note', `gno.land/r/${NS}/tavern2`, 'Post', ['Hello from the browser wallet test']],
    ['Claim reward', `gno.land/r/${NS}/tavern2`, 'ClaimReward', []],
  ];
  for (const [label, pkg, fn, args] of steps) {
    if (process.env.ONLY && process.env.ONLY !== label) continue;
    try {
      const r = await T.call(pkg, fn, args);
      console.log('OK  ', label, JSON.stringify(r));
    } catch (e) { console.log('FAIL', label, (e && e.message) || e); break; }
  }
  console.log('final balance:', await T.balance(RPC));
})().catch(e => { console.log('ERROR', (e && e.message) || e); process.exit(1); });

// Runs ../wallet.js the way a browser would: no Buffer, no process, no require.
// Usage: node browsersim.cjs   (needs network to read a balance from Onyx)
const vm = require('vm'), fs = require('fs');
const w = {};
const ctx = { window: w, self: w, crypto: require('crypto').webcrypto, TextEncoder, TextDecoder, atob, btoa, fetch, URL, setTimeout, clearTimeout, console, navigator: { userAgent: 'x' }, location: { href: 'http://x/' } };
w.window = w; w.crypto = ctx.crypto; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../wallet.js', 'utf8'), ctx);
(async () => {
  const T = ctx.window.TCWallet || ctx.TCWallet;
  const RPC = 'https://rpc.onyx.testnets.gno.land:443';
  console.log('process/require visible to the bundle:', typeof ctx.process, typeof ctx.require);
  const m = T.newMnemonic(); console.log('words', m.split(' ').length, 'valid', T.validMnemonic(m));
  const a = await T.open(m, RPC); console.log('addr', a);
  console.log('balance', await T.balance(RPC));
})().catch(e => { console.log('FAIL', (e && e.message) || e); process.exit(1); });

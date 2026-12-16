// Browser key + signer for Tavern Commons. Bundled to ../wallet.js by `npm run build`.
// No wallet extension is needed, so it works on phones and tablets. The recovery
// phrase lives only in memory unless the player asks the page to remember it.
import { GnoWallet, GnoJSONRPCProvider } from '@gnolang/gno-js-client';
import { TransactionEndpoint } from '@gnolang/tm2-js-client';
import { Bip39 } from '@cosmjs/crypto';

let provider = null, providerUrl = '', wallet = null, addr = '';

async function prov(rpc) {
  if (!provider || providerUrl !== rpc) { provider = await GnoJSONRPCProvider.create(rpc); providerUrl = rpc; }
  return provider;
}
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); }
function unb64(s) { try { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new TextDecoder().decode(u); } catch (e) { return ''; } }

window.TCWallet = {
  newMnemonic() { return Bip39.encode(crypto.getRandomValues(new Uint8Array(32))).toString(); },
  validMnemonic(m) { try { Bip39.decode(String(m).trim().toLowerCase().replace(/\s+/g, ' ')); return true; } catch (e) { return false; } },
  async open(mnemonic, rpc) {
    const m = String(mnemonic).trim().toLowerCase().replace(/\s+/g, ' ');
    const w = await GnoWallet.fromMnemonic(m);
    w.connect(await prov(rpc));
    wallet = w; addr = await w.getAddress();
    return addr;
  },
  address() { return addr; },
  isOpen() { return !!wallet; },
  forget() { wallet = null; addr = ''; },
  async balance(rpc) { const p = await prov(rpc); return Number(await p.getBalance(addr, 'ugnot')); },
  // Signs and broadcasts one realm call and waits for it to be committed.
  async call(pkgPath, fn, args, gasWanted) {
    if (!wallet) throw new Error('No key loaded');
    const fee = { gas_wanted: BigInt(gasWanted || 30000000), gas_fee: '1000000ugnot' };
    const res = await wallet.callMethod(pkgPath, fn, args || [], TransactionEndpoint.BROADCAST_TX_COMMIT, undefined, undefined, fee);
    const d = res && res.deliver_tx, base = d && (d.ResponseBase || d);
    if (res && res.check_tx && res.check_tx.ResponseBase && res.check_tx.ResponseBase.Error) throw new Error('rejected: ' + JSON.stringify(res.check_tx.ResponseBase.Error).slice(0, 300));
    if (base && base.Error) throw new Error('failed: ' + (base.Log || JSON.stringify(base.Error)).slice(0, 400));
    return { hash: res && res.hash ? (typeof res.hash === 'string' ? res.hash : b64(res.hash)) : '', height: res && res.height, data: base && base.Data ? unb64(typeof base.Data === 'string' ? base.Data : b64(base.Data)) : '' };
  }
};

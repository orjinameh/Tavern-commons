#!/usr/bin/env node
// Run the whole Tavern Commons + Propforge story once, on chain, from your key.
// It leaves real transactions behind that judges can look up.
//
//   NETWORK=testnet NS=g1... KEY=mykey node scripts/demo.mjs            dry run (prints commands)
//   NETWORK=testnet NS=g1... KEY=mykey EXECUTE=1 node scripts/demo.mjs  broadcast
//
// Steps: claim a Wristband pass, join the village, list the Tavern and the
// Vault, check in at the Tavern, pin a note on its board, claim its reward,
// enter the Vault with the pass.
// TAVERN_NAME (default tavern): the package name of the Grand Tavern realm.
// Optional: REMOTE, CHAIN_ID, PLAYER_NAME, GAS_FEE, GAS_WANTED.
// The key password is asked once, hidden, kept in memory only.
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';

const NETWORKS = {
  testnet: { chainId: 'onyx-1', remote: 'https://rpc.onyx.testnets.gno.land:443' },
  mainnet: { chainId: 'gnoland-1', remote: 'https://rpc.gno.land:443' },
};
const network = process.env.NETWORK;
if (!NETWORKS[network]) { console.error('set NETWORK=testnet or NETWORK=mainnet'); process.exit(1); }
const ns = process.env.NS, key = process.env.KEY;
if (!ns || !key) { console.error('set NS (your namespace or g1... address) and KEY (gnokey key name)'); process.exit(1); }
const net = { ...NETWORKS[network] };
if (process.env.REMOTE) net.remote = process.env.REMOTE;
if (process.env.CHAIN_ID) net.chainId = process.env.CHAIN_ID;
const execute = process.env.EXECUTE === '1';
const gasFee = process.env.GAS_FEE || '1000000ugnot';
const gasWanted = process.env.GAS_WANTED || '30000000';
const player = process.env.PLAYER_NAME || 'Gnome Builder';
const r = (name) => `gno.land/r/${ns}/${name}`;
const tavernName = process.env.TAVERN_NAME || 'tavern';

function askHidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = false;
    rl._writeToOutput = (str) => { if (!rl.stdoutMuted || str === '\r\n' || str === '\n') rl.output.write(str); };
    process.stdout.write(q);
    rl.stdoutMuted = true;
    rl.question('', (ans) => { rl.close(); resolve(ans); });
  });
}

let passID = process.env.PASS_ID || 'wb-000001';
const steps = [
  { label: 'Claim a Wristband pass (24h, opens every venue)', pkg: 'propforge', fn: 'ClaimDefault', args: [], capture: /wb-\d{6}/ },
  { label: 'Join the village', pkg: 'commons', fn: 'Join', args: [player] },
  { label: 'List the Tavern (open room)', pkg: 'commons', fn: 'Register', args: [
    'tavern', 'The Grand Tavern', 'Chill, chat and make friends. Board, quest and reward inside.', r(tavernName), 'cozy,social', 'false',
    'theme=tavern;props=table,fireplace,banner;actions=checkin,board,quest,reward'] },
  { label: 'List the Vault (pass-gated room)', pkg: 'commons', fn: 'Register', args: [
    'vault', 'The Vault', 'Opens only for a valid Wristband pass.', r('vault'), 'gated,pass', 'true',
    'theme=vault;props=chest,banner,table;actions=reward'] },
  { label: 'Check in at the Tavern', pkg: tavernName, fn: 'CheckIn', args: [] },
  { label: 'Pin a note on the Tavern board', pkg: tavernName, fn: 'Post', args: ['Hello from the first adventurer of the village'] },
  { label: 'Claim the Tavern Banner (quest reward)', pkg: tavernName, fn: 'ClaimReward', args: [] },
  { label: 'Enter the Vault with the pass', pkg: 'vault', fn: 'Enter', args: () => [passID] },
];

console.log(`network: ${network} (${net.chainId})   remote: ${net.remote}   ${execute ? 'MODE: EXECUTE' : 'MODE: dry run (EXECUTE=1 to broadcast)'}\n`);
const password = execute ? await askHidden('Key password (typed once, not stored): ') : '';
let failed = false;
for (const s of steps) {
  const fnArgs = typeof s.args === 'function' ? s.args() : s.args;
  const a = ['maketx', 'call', '-pkgpath', r(s.pkg), '-func', s.fn];
  for (const x of fnArgs) a.push('-args', x);
  if (execute) a.push('-insecure-password-stdin');
  a.push('-gas-fee', gasFee, '-gas-wanted', gasWanted, '-broadcast', '-chainid', net.chainId, '-remote', net.remote, key);
  console.log(`# ${s.label}`);
  if (!execute) { console.log(['gnokey', ...a].map((x) => `'${String(x).replace(/'/g, `'\\''`)}'`).join(' ') + '\n'); continue; }
  const res = spawnSync('gnokey', a, { input: password + '\n', stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8' });
  const out = (res.stdout || '') + '\n' + (res.stderr || '');
  if (res.status !== 0) {
    console.log('  FAILED\n' + out.trim().split('\n').slice(0, 12).map((l) => '  ' + l).join('\n'));
    failed = true;
    break;
  }
  const height = (out.match(/HEIGHT:\s*(\d+)/) || [])[1];
  const hash = (out.match(/TX HASH:\s*(\S+)/) || [])[1];
  const data = (out.match(/DATA:\s*(.*)/) || [])[1];
  if (s.capture) { const m = out.match(s.capture); if (m) passID = m[0]; }
  console.log(`  ok  height ${height || '?'}  tx ${hash || '?'}${data ? `  returned ${data}` : ''}`);
}
if (execute && !failed) console.log(`\nDone. Pass ID: ${passID}`);
process.exit(failed ? 1 : 0);

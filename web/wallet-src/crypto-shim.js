// Browser stand-in for Node's `crypto`, which the Gno client imports for random bytes.
export default { randomFillSync(arr) { globalThis.crypto.getRandomValues(arr); return arr; } };
export const webcrypto = globalThis.crypto;

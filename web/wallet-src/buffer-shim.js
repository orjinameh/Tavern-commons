// Browsers have no global Buffer; the Gno/Tendermint clients expect one.
import { Buffer } from 'buffer';
export { Buffer };

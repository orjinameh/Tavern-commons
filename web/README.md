# Tavern Commons: village frontend

A dependency-free voxel village. Plain HTML, CSS and JS on a Canvas2D isometric
renderer. No build step, no packages, no CDN. Muted, Minecraft-style look: textured
blocks and three face shades.

Each room in the `commons` realm becomes a building on a plot around the village
square. Every building, prop and gnome is a Propforge model, loaded
from the Propforge realm; `models.seed.json` is the bundled fallback.

`voxel.js` and `models.seed.json` are copies of `kit/voxel.js` and `kit/seed.json`
from the Propforge repo. If you change the models there, copy them here.

## Run it

```bash
cd web
python3 -m http.server 8000      # any static file server works
# open http://localhost:8000/?demo=1
```

It is static, so any host works (GitHub Pages, Netlify, Cloudflare Pages).

## Point it at your deployment

Edit `config.js`:

| Key | Meaning |
|---|---|
| `rpc` | Gno RPC. Mainnet `https://rpc.gno.land:443`; testnet `https://rpc.onyx.testnets.gno.land:443` |
| `chainId` | `gnoland-1` (mainnet) or `onyx-1` (testnet) |
| `commonsPath` | Your deployed registry, e.g. `gno.land/r/YOUR_NAMESPACE/commons` |
| `propforgePath` | Your deployed Propforge realm, e.g. `gno.land/r/YOUR_NAMESPACE/propforge` |
| `gnoweb` | Base URL for "open in gnoweb" links |
| `mode` | `auto` (live, then `rooms.json`, then demo), `live`, or `demo` |

URL overrides, handy for testing:

| Param | Effect |
|---|---|
| `?demo=1` | Built-in demo rooms, no network |
| `?rpc=URL` | Override the RPC endpoint |
| `?commons=PATH` | Override the registry realm path |
| `?propforge=PATH` | Override the Propforge realm path |

The status chip in the header says where the data came from: `LIVE`, `SNAPSHOT`
(from `rooms.json`) or `DEMO DATA`.

## Snapshot fallback

If the live read fails the page tries `rooms.json` next to `index.html`. Copy
`rooms.example.json` to `rooms.json` and replace the paths, or save the output of
`commons:json/rooms`. It is not shipped as `rooms.json` on purpose, so a failed live
read shows `DEMO DATA` instead of pretending to be a snapshot.

## Pass check

"Pass" in the toolbar takes a pass ID, asks each gated room's `pass/<id>` page whether
the door is open, and turns the guard gnome's wristband green or red. It is a read-only
query. Entering a room is still a transaction; the panel shows the command.

## How it reads the chain

JSON-RPC `abci_query` with `path: "vm/qrender"` and `data` set to the base64 of
`<pkgpath>:<renderpath>`, decoded from `result.response.ResponseBase.Data`.

## Verified and unverified

- Verified in a headless browser in demo mode: rendering, rotation, picking, mobile
  layout, the pass check. Chain text only ever goes through `textContent`, so hostile
  room names render as inert text.
- **Not verified against the real gno.land RPC.** Check on first run whether the
  endpoint allows browser requests (CORS) and that the response has the shape above.
  The browser console logs the reason for any failed read, and the page falls back
  automatically.

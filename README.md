# Tavern Commons

A village of rooms on Gno.land. Anyone can add a room, any room can open or close its
door on an access pass, and the whole thing is drawn as a little Minecraft-style 3D
village in the browser. Tap a building and the camera glides to it; press **Enter room**
and you are inside: a themed room with a gnome host, who is here, a message board, a quest
and an item reward, all backed by on-chain calls.

Tavern Commons is the **place**. Propforge (a separate hackathon entry)
is the **library of models and passes** it is built on: every building, prop and gnome in
the village is a Propforge model, and the gated rooms check Propforge's Wristband passes.

## What is in this repo

`chain/` holds the Gno packages. `web/` holds the village frontend (static files, no
build step, no dependencies; see `web/README.md`).

| Package | Path | What it does |
|---|---|---|
| `manifest` | `chain/p/manifest` | Pure. The fixed kit (themes, props, actions) a room uses to describe how it looks. Bad values fall back to defaults. |
| `commons` | `chain/r/commons` | The village registry. Anyone lists a room (max 3 per address); owners delist; players `Join` with a name. Serves the village page and JSON for frontends. |
| `tavern` | `chain/r/tavern` | **The Grand Tavern, the full-interior template room.** Visitor log (`CheckIn`), message board (`Post`), one quest, one item reward (`ClaimReward`), an owner-set greeting. Serves `json/state` and `me/<address>` for the interior view. |
| `vault` | `chain/r/vault` | A pass-gated room. It calls Propforge's `IsValid`. The template for a gated room. |

`manifest`, `commons` and `tavern` are self-contained. `vault` is the only package that
imports another entry, **Propforge**, which must be deployed first.

## Room interiors

Select a building and press **Enter room**. The village is replaced by one themed room
(the theme sets floor, walls and colours; the layout's props are Propforge models scaled
up for the inside view). In the room you get:

- the **gnome host** and a greeting the room owner can change on chain (`SetGreeting`);
- **who is here**: the newest visitors drawn as gnomes, you in gold;
- **the quest** with live progress (check in, pin a note, claim the reward);
- **actions**: Check in, Pin a note, Claim reward, Exit room. Each one is a signed call to
  the room's realm (`CheckIn`, `Post`, `ClaimReward`);
- the **message board** (papers appear on the wall as notes are pinned), your
  **inventory** (the Tavern Banner hangs on the wall once you own it), and the room's own
  on-chain Render page.

The Grand Tavern (`chain/r/tavern`) is the template. To make your own room, copy it,
change the constants and `Layout()`, deploy and `Register` it. The interior reads any room
through three pages: `json/state` (the whole room), `me/<address>` (one visitor's
progress) and the plain Render page. A room that only has the plain page (like the Vault)
still gets a scene, a host, a visitor list read from its page and the actions its layout
declares, so every listed room can be entered.

Room owners control the theme, description and layout (set at `Register`), the greeting and
quest text (`SetGreeting`, `SetQuest`, owner only), who may enter (`gated`, or any rule in
their own realm) and the reward (the constants in their realm).

In the browser you do not need a wallet app: **Connect key** creates a 24-word key in the
page (or takes your own phrase), which works on phones and tablets. Use a throwaway key
for demos; the phrase stays in the tab unless you tick "Remember on this device".

## How a room joins the village

1. Copy `chain/r/tavern` (open) or `chain/r/vault` (gated). Change the constants, the
   text and `Layout()`.
2. Deploy it as a realm.
3. List it: `commons.Register(id, name, description, path, tags, gated, layout)`.

The registry stores listings only. A room's logic lives in its own realm. `gated` is the
room's own claim; Gno source is readable, so anyone can verify it.

## Rooms describe themselves with data, not code

A room never ships models or scripts. It returns one line and the frontend draws the
room from Propforge models:

```
theme=vault;props=chest,banner,table;actions=reward
```

`theme=X` draws the Propforge model `bld_X`, and each prop `Y` draws `prop_Y`. A prop can
also pin any model with a reference, e.g. `bookshelf@2?shelves=4` or
`prop_banner@1?banner=wool_blue`, so a room owner can publish their own model to
Propforge and use it here. `commons.Register` normalizes the line, so a bad value can
never break a scene. There is no on-chain dependency from `commons` on Propforge.

Frontends read `commons:json/rooms` for the village and `propforge:json/model/<id>` for
the models. If a model cannot be loaded, the village uses the copy bundled in
`web/models.seed.json`.

Gated rooms get a gnome guard. His hat varies, and the wristband on his hand shows the
door state: gold when unknown, green when the pass in the toolbar opens it, red when
closed. The village square has a gnome and a wristband on a pedestal.

## A gated room, in one call

```go
func Enter(cur realm, passID string) (bool, error) {
    caller := cur.Previous().Address()
    if !propforge.IsValid(passID, caller, VenueID) {
        return false, errors.New("vault: pass not valid")
    }
    // record a receipt, emit an event
}
```

The pass decides who may enter and when (the owner, a delegate while it is lent, nobody
once it expires or is revoked). The vault keeps its own receipts and never copies pass
state. A failed call writes nothing.

## Rules built in

- The owner of a listing is always the transaction caller, never an argument.
- Max 3 rooms per address; IDs and paths are unique; the owner can delist.
- Rendered text is checked for markdown-breaking characters.
- Room paths must start with `gno.land/r/`.
- The Tavern allows one check-in per address. Only checked-in visitors can post (max 3
  notes each, 140 plain characters, no markup characters); the board keeps the newest 40.
- The reward needs a check-in and a note, and is given once per address.
- `SetGreeting` and `SetQuest` check the caller against the `Owner` constant.

## Tests

```bash
./scripts/test.sh -v
```

| Package | Tests | Covers |
|---|---:|---|
| `manifest` | 11 | fallbacks, prop cap, action dedupe, library refs, parse and normalize |
| `commons` | 9 | register, validation, limits, owner-only delist, join, JSON |
| `tavern` | 7 | check-in once per address, post needs check-in, note validation and limit, quest reward, owner-only setters, render and JSON pages, layout |
| `vault` | 8 | owner in, stranger out, lend swaps who may enter, expiry closes the door, revoke, scope, unknown pass |

The vault tests need Propforge next to this repo (`../propforge`, or set
`PROPFORGE_DIR`). The script builds a temporary workspace holding both. Without Propforge
it skips them and says so.

## Deploy

Deploy **Propforge first**, then this repo, to testnet (`onyx-1`) and then to mainnet
(`gnoland-1`), always from the **same key**. The script prints the commands and changes
nothing unless `EXECUTE=1`. It works on a copy in `.deploy/` and swaps the `dev`
namespace in the imports for yours.

```bash
export NETWORK=testnet NS=g1youraddress KEY=mykey
./scripts/deploy.sh                    # dry run
EXECUTE=1 ./scripts/deploy.sh          # manifest, commons, tavern, vault
```

If Propforge lives at a different path, set `PROPFORGE_PATH`. The flags and gas values
are defaults; compare them with `gnokey maketx addpkg -h` and raise `GAS_WANTED` if a
deploy runs out of gas. Then:

1. Call `commons.Register` for your rooms (see the demo).
2. Set `rpc`, `chainId`, `commonsPath` and `propforgePath` in `web/config.js`, and host
   `web/` on any static host.
3. On DoraHacks (My BUIDLs, your build, Edit, Details), add at the top before the
   deadline:

```
Mainnet deployment link: https://gno.land/r/YOUR_NAMESPACE/commons
Mainnet realm or package path: gno.land/r/YOUR_NAMESPACE/commons
```

## Demo (about 2 minutes)

1. **The village.** Open `web/` (try `?demo=1`) or the `commons` page: the Tavern is
   open; the Vault shows a gnome guard with a red or green wristband.
2. **Join.** Two players call `commons.Join`.
3. **Add a room.** Deploy a copy of the Tavern, call `commons.Register`, and watch it
   appear in the village and in `commons:json/rooms`.
4. **Open room.** A player calls `tavern.CheckIn`; the visitor log updates.
5. **Gated room.** Without a pass, `vault.Enter` is refused. With a valid Propforge pass
   it succeeds. After the pass is lent or expires, the door follows, and the gnome's
   wristband changes colour.

```bash
gnokey maketx call \
  -pkgpath "gno.land/r/YOUR_NAMESPACE/tavern" \
  -func "CheckIn" \
  -gas-fee 1000000ugnot -gas-wanted 5000000 \
  -broadcast -chainid gnoland-1 -remote https://rpc.gno.land:443 \
  KEY_NAME
```

## Live on testnet (Onyx, `onyx-1`)

Everything is deployed from one address, `g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q`, and every package shows `live`
on the package-status page. Open any of these in gnoweb:

| Package | Path | Block | gnoweb |
|---|---|---:|---|
| `manifest` | `gno.land/p/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/manifest` | 1848310 | [open](https://onyx.testnets.gno.land/p/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/manifest) |
| `commons` (village registry) | `gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/commons` | 1848313 | [open](https://onyx.testnets.gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/commons) |
| `tavern` (v1, check-in only, superseded) | `gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/tavern` | 1848315 | [open](https://onyx.testnets.gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/tavern) |
| `tavern2` (the Grand Tavern with board, quest, reward) | `gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/tavern2` | 1885484 | [open](https://onyx.testnets.gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/tavern2) |
| `vault` (pass-gated room) | `gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/vault` | 1848317 | [open](https://onyx.testnets.gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/vault) |
| `propforge` (the library it builds on) | `gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/propforge` | 1839807 | [open](https://onyx.testnets.gno.land/r/g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q/propforge) |

Realms are immutable, so the full Grand Tavern was deployed as `tavern2` next to the first
`tavern` and re-listed in Commons (`scripts/upgrade-tavern-testnet.sh`). On mainnet it is
deployed once, as `tavern`.

### Proof: the whole flow ran on chain

Run with `scripts/demo.mjs`. Each hash can be checked with
`python3 scripts/verify-tx.py HASH` (read only; nothing is sent).

| Step | Block | Transaction |
|---|---:|---|
| Claim a Wristband pass (`ClaimDefault`, pass `wb-000001`) | 1860900 | `eiuYCGyfI8DMPrCeY6CGKoJjg7S1Mxrpe5F1tfXuH7Y=` |
| Join the village (`commons.Join`) | 1860901 | `75yhkY95qShV/vs+FlhmaHR55TyGlKJ24aWIf89AlKI=` |
| List the Tavern (`commons.Register`) | 1860902 | `828VT1Z5G/DL0n1EvN3nb3GTAB0rzeLJ45CSelYLS9U=` |
| List the Vault (`commons.Register`) | 1860903 | `6tIK/tOqSPQ0o6a4IT3nFPSr3oZGK6qxERWzszEceK8=` |
| Check in at the Tavern (`CheckIn`) | 1860904 | `xb8vilUc+af2TajJ8OhuUvggEMUpxZlBfEUoECVEGWY=` |
| Enter the Vault with the pass (`vault.Enter`) | 1860905 | `Di+BSn9/N8y72ThkRZs7U68FaXFN+1hURIhUesuT4aQ=` |
| Deploy `tavern2` | 1885484 | `pvBQkCROZdCCbt/LD+o2peGyYvuxTaX5055vHQCfsKw=` |
| Delist the old tavern (`commons.Remove`) | 1885487 | `WmbtAXiDcI6hqi0+i18+m3vWnNvvIGyq1LhMAgY1Wd4=` |
| List the new Grand Tavern (`commons.Register`) | 1885513 | `hwJwHHgOIBYd0zAImVwzoykTQrZd0nspSosuANe3eIY=` |

A key created inside the browser page (no wallet extension, so it works on a phone or tablet) signed these
through `web/wallet.js`. The key is the visitor `g1zx65g4znpk8k5z26h4kr795re58jlwelkycheh`:

| Step | Block | Transaction |
|---|---:|---|
| Claim a Wristband pass (pass `wb-000003`) | 1891594 | `LJ/6PbzaeC93v5Mjzymkwig31y8LKbaqBXn6JlpzsGY=` |
| Pin a note on the board (`Post`) | 1891596 | `w4W8FzPvktxm5JhLALZu6Cf4NLTGNBPdHtJ+XFRtAQ8=` |
| Claim the Tavern Banner (`ClaimReward`) | 1891653 | `hoDnY1grWUITEFL2rKUSnVq96NbC509h64ICIdkcoWA=` |

### Verify it yourself (read only)

```bash
NS=g1xlctt0s9japau5n4afdgzqudpx5rj8eplew93q
R=https://rpc.onyx.testnets.gno.land:443
gnokey query vm/qrender -data "gno.land/r/$NS/commons:json/rooms" -remote $R     # the listed rooms
gnokey query vm/qrender -data "gno.land/r/$NS/tavern2:json/state" -remote $R     # the Tavern interior state
gnokey query vm/qrender -data "gno.land/r/$NS/vault:" -remote $R                  # vault receipts
gnokey query vm/qpkgmeta_json -data "gno.land/r/$NS/tavern2" -remote $R          # status: live
```

### Try it yourself

1. Serve the village: `cd web && python3 -m http.server 8080`, open it (add `?demo=1` to
   play with local data and no key).
2. **Connect key** -> **Create a new key**, write the words down, then fund the address from
   the [faucet](https://faucet.onyx.testnets.gno.land).
3. Tap the gnome host: **Claim** a Wristband pass, **Join** the village.
4. Tap **The Grand Tavern**, **Enter room**: check in, pin a note, claim the Tavern Banner.
5. Tap **The Vault**, **Enter room**: *Enter with wb-...*. Without a pass it is refused.

## Status (honest)

- **Verified on the real `gno` toolchain:** all 35 tests above pass.
- **Deployed and exercised on testnet:** the six steps above ran on chain with transaction
  hashes you can check, the village reads the live registry, and the browser wallet signed
  real transactions.
- **Mainnet:** see the mainnet section once deployed; this repo's deploy script targets it
  with `NETWORK=mainnet`.
- **Frontend limits:** the 3D scene is a Canvas2D isometric renderer, tested in a headless
  browser and on an iPad. The interior is a first version: gnomes can overlap when a room
  is crowded, and only the newest five visitors are drawn.

## Known limits and roadmap

- The registry cannot prove a listed path is a real deployed realm; listings are claims.
- 14 plots are drawn around the tavern. More rooms are listed in the sidebar.
- Items live inside the room's own realm (the Tavern's inventory); a cross-realm item
  standard needs a way to authenticate the calling realm.
- **Better 3D models.** The village is built from simple starter models, and the gnomes are
  rough. Better characters and buildings are the first roadmap item; they are published to
  Propforge, so the village upgrades without a redeploy.
- **Next:** walking gnomes, per-room colours, more room actions (trading, mini-games), and
  community models published straight from Propforge.

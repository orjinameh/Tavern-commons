#!/usr/bin/env bash
# Deploy Tavern Commons to Gno.land.
#
# SAFE BY DEFAULT: without EXECUTE=1 this only prints the commands.
# It never edits the repo: it works on a copy in .deploy/ with your namespace
# swapped in, then deploys the packages in dependency order.
#
# Required:
#   NETWORK  testnet | mainnet
#              testnet = onyx-1,    https://rpc.onyx.testnets.gno.land:443
#              mainnet = gnoland-1, https://rpc.gno.land:443
#   NS       your realm namespace: a registered username, or your address (g1...)
#   KEY      the gnokey key name that holds the GNOT (the same key you used on testnet)
# Optional:
#   PROPFORGE_PATH   full path of the deployed Propforge realm (the vault reads
#                    Wristband passes from it). Default: gno.land/r/$NS/propforge,
#                    which is right when you deploy both entries from the same key.
#                    Deploy Propforge FIRST: the vault imports it.
#   TAVERN_NAME      package name of the Grand Tavern realm (default: tavern). Use another
#                    name when an older tavern is already deployed on that network.
#   EXECUTE=1        actually broadcast (otherwise a dry run)
#   ONLY=p/params                          deploy just one package (dir under chain/)
#   REMOTE, CHAIN_ID, GAS_FEE, GAS_WANTED   override the network defaults
#
# Example:
#   NETWORK=testnet NS=g1youraddress KEY=mykey ./scripts/deploy.sh            # dry run
#   NETWORK=testnet NS=g1youraddress KEY=mykey EXECUTE=1 ./scripts/deploy.sh  # for real
#
# Check the flags against `gnokey maketx addpkg -h` for your gnokey version first.
set -euo pipefail

: "${NS:?set NS to your namespace or address}"
: "${KEY:?set KEY to your gnokey key name}"
: "${NETWORK:?set NETWORK to testnet or mainnet}"
case "$NETWORK" in
	testnet) DEF_CHAIN=onyx-1;    DEF_REMOTE=https://rpc.onyx.testnets.gno.land:443 ;;
	mainnet) DEF_CHAIN=gnoland-1; DEF_REMOTE=https://rpc.gno.land:443 ;;
	*) echo "NETWORK must be testnet or mainnet" >&2; exit 1 ;;
esac
REMOTE="${REMOTE:-$DEF_REMOTE}"
CHAIN_ID="${CHAIN_ID:-$DEF_CHAIN}"
GAS_FEE="${GAS_FEE:-1000000ugnot}"
GAS_WANTED="${GAS_WANTED:-20000000}"
EXECUTE="${EXECUTE:-0}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$ROOT/.deploy"

rm -rf "$WORK"
mkdir -p "$WORK"
cp -r "$ROOT/chain" "$WORK/chain"
find "$WORK/chain" -name '*_test.gno' -delete

# Point the vault at the real Propforge deployment before the generic rewrite.
PROPFORGE_PATH="${PROPFORGE_PATH:-gno.land/r/${NS}/propforge}"
grep -rl 'gno.land/r/dev/propforge' "$WORK/chain" | xargs -r sed -i "s#gno.land/r/dev/propforge#${PROPFORGE_PATH}#g"
grep -rl 'gno.land/[pr]/dev/' "$WORK/chain" | xargs -r sed -i "s#gno.land/\([pr]\)/dev/#gno.land/\1/${NS}/#g"
# Markdown links inside Render() output use bare /r/dev/... paths; rewrite them too.
grep -rl '(/[pr]/dev/' "$WORK/chain" | xargs -r sed -i "s#(/r/dev/propforge#(${PROPFORGE_PATH#gno.land}#g; s#(/\([pr]\)/dev/#(/\1/${NS}/#g"

# A renamed tavern (TAVERN_NAME) needs its package name and module path to match.
if [[ -n "${TAVERN_NAME:-}" && "$TAVERN_NAME" != "tavern" ]]; then
	sed -i "s/^package tavern\$/package ${TAVERN_NAME}/" "$WORK/chain/r/tavern/tavern.gno"
	sed -i "s#/tavern\"#/${TAVERN_NAME}\"#" "$WORK/chain/r/tavern/gnomod.toml"
fi

PKGS=(
	"p/manifest:gno.land/p/${NS}/manifest"
	"r/commons:gno.land/r/${NS}/commons"
	"r/tavern:gno.land/r/${NS}/${TAVERN_NAME:-tavern}"
	"r/vault:gno.land/r/${NS}/vault"
)

echo "network: $NETWORK   namespace: $NS   chain: $CHAIN_ID   remote: $REMOTE"
[[ "$EXECUTE" == "1" ]] && echo "MODE: EXECUTE (broadcasting)" || echo "MODE: dry run (set EXECUTE=1 to broadcast)"
echo

for entry in "${PKGS[@]}"; do
	dir="${entry%%:*}"
	path="${entry##*:}"
	[[ -n "${ONLY:-}" && "$ONLY" != "$dir" ]] && continue
	cmd=(gnokey maketx addpkg
		-pkgpath "$path"
		-pkgdir "$WORK/chain/$dir"
		-gas-fee "$GAS_FEE" -gas-wanted "$GAS_WANTED"
		-broadcast -chainid "$CHAIN_ID" -remote "$REMOTE"
		"$KEY")
	echo "==> $path"
	if [[ "$EXECUTE" == "1" ]]; then
		"${cmd[@]}"
	else
		printf '    %q' "${cmd[@]}"; echo
	fi
done

echo
echo "Done. Next: open the commons realm in gnoweb (gno.land/r/${NS}/commons) and register your rooms."

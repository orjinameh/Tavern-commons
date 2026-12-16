#!/usr/bin/env bash
# Testnet only: move the Grand Tavern to its full-interior version.
#
# Realms on Gno.land are immutable, so the new tavern (message board, quest, item
# reward) is deployed as a new package `tavern2` next to the first `tavern`.
# Then the village listing "tavern" is re-pointed at it: Remove, then Register.
# (On mainnet nothing needs upgrading: deploy.sh deploys the full tavern as `tavern`.)
#
# You type your key password for each of the three signatures. Nothing is stored.
#
#   NS=g1... KEY=hackathon ./scripts/upgrade-tavern-testnet.sh
set -euo pipefail
: "${NS:?set NS to your address}"
: "${KEY:?set KEY to your gnokey key name}"
REMOTE="${REMOTE:-https://rpc.onyx.testnets.gno.land:443}"
CHAIN_ID="${CHAIN_ID:-onyx-1}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMMONS="gno.land/r/${NS}/commons"
NEW="gno.land/r/${NS}/tavern2"
LAYOUT="theme=tavern;props=table,fireplace,banner;actions=checkin,board,quest,reward"

echo "1/3 deploy ${NEW}"
NETWORK=testnet NS="$NS" KEY="$KEY" TAVERN_NAME=tavern2 ONLY=r/tavern EXECUTE=1 "$ROOT/scripts/deploy.sh"

call() {
	gnokey maketx call -pkgpath "$COMMONS" -func "$1" "${@:2}" \
		-gas-fee 1000000ugnot -gas-wanted 12000000 \
		-broadcast -chainid "$CHAIN_ID" -remote "$REMOTE" "$KEY"
}

echo "2/3 remove the old listing"
call Remove -args tavern

echo "3/3 list the new Grand Tavern"
call Register -args tavern -args "The Grand Tavern" \
	-args "Chill, chat and make friends. Board, quest and reward inside." \
	-args "$NEW" -args "cozy,social" -args false -args "$LAYOUT"

echo "Done. Reload the village: the Grand Tavern now has a board, a quest and a reward."

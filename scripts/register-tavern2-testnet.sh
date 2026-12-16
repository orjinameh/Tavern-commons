#!/usr/bin/env bash
# Testnet only: list the new Grand Tavern (tavern2) in Commons. Run this if step 3 of
# upgrade-tavern-testnet.sh failed (the deploy and the removal of the old listing are done).
#   NS=g1... KEY=hackathon ./scripts/register-tavern2-testnet.sh
set -euo pipefail
: "${NS:?set NS to your address}"
: "${KEY:?set KEY to your gnokey key name}"
gnokey maketx call -pkgpath "gno.land/r/${NS}/commons" -func Register \
	-args tavern -args "The Grand Tavern" \
	-args "Chill, chat and make friends. Board, quest and reward inside." \
	-args "gno.land/r/${NS}/tavern2" -args "cozy,social" -args false \
	-args "theme=tavern;props=table,fireplace,banner;actions=checkin,board,quest,reward" \
	-gas-fee 1000000ugnot -gas-wanted 12000000 \
	-broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 "$KEY"

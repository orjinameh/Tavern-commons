#!/usr/bin/env bash
# Run the Gno unit tests for Tavern Commons.
#
# manifest, commons and tavern are self-contained. The vault is the optional
# pass-gated example room: it imports the Propforge realm (Wristband passes), so its tests
# run only when a Propforge checkout is available (set PROPFORGE_DIR, or place
# it at ../propforge next to this repo).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v gno >/dev/null 2>&1; then
	export PATH="$HOME/.gno/bin:$PATH"
fi
if ! command -v gno >/dev/null 2>&1; then
	echo "error: gno not found. Install it or add \$HOME/.gno/bin to PATH." >&2
	exit 1
fi
if [[ -z "${GNOROOT:-}" && -d "$HOME/.gno/gno-src" ]]; then
	export GNOROOT="$HOME/.gno/gno-src"
fi

for pkg in chain/p/manifest chain/r/commons chain/r/tavern; do
	echo "==> gno test $pkg"
	(cd "$ROOT/$pkg" && gno test . "$@")
done

PF="${PROPFORGE_DIR:-$ROOT/../propforge}"
if [[ -d "$PF/chain/r/propforge" ]]; then
	# The vault imports Propforge, which lives in its own repo. Build a
	# throwaway workspace holding both so gno can resolve the import.
	TMP="$(mktemp -d)"
	trap 'rm -rf "$TMP"' EXIT
	cp -r "$PF/chain" "$TMP/chain"
	cp -r "$ROOT/chain/." "$TMP/chain/"
	cp "$ROOT/gnowork.toml" "$TMP/gnowork.toml"
	echo "==> gno test chain/r/vault (with Propforge at $PF)"
	(cd "$TMP/chain/r/vault" && gno test . "$@")
else
	echo "==> skipping chain/r/vault: no Propforge checkout found (set PROPFORGE_DIR)"
fi

echo "done"

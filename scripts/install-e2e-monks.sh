#!/usr/bin/env bash
#
# install-e2e-monks.sh: download Monk's modules (ironmonk108) into the gitignored
# test-module cache for tests/e2e/monks-modules.spec.ts. Their code is never committed.
# The world enables them only when E2E_MONKS=1 is set for the run, so no other spec
# sees them. A module already in the cache is kept; FORCE=1 downloads it again.
#
#   scripts/install-e2e-monks.sh
#   E2E_MONKS=1 pnpm test:e2e tests/e2e/monks-modules.spec.ts

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CACHE_DIR="${SCRIPT_DIR}/.foundry-test-modules"
mkdir -p "${CACHE_DIR}"

# "<module id> <repository>"; the two differ for hotbar-expansion.
while read -r id repo; do
    dest="${CACHE_DIR}/${id}"
    if [[ -f "${dest}/module.json" && "${FORCE:-}" != "1" ]]; then
        echo "[install-e2e-monks] ${id}: already present (FORCE=1 to download again)"
        continue
    fi
    tmp="$(mktemp -d)"
    if curl -fsSL --retry 3 "https://github.com/ironmonk108/${repo}/archive/refs/heads/main.tar.gz" | tar -xz -C "${tmp}" --strip-components=1 &&
        [[ -f "${tmp}/module.json" ]]; then
        rm -rf "${dest}"
        cp -r "${tmp}" "${dest}"
        chmod 755 "${dest}"
        echo "[install-e2e-monks] ${id}: installed"
    else
        echo "[install-e2e-monks] ${id}: download failed; the spec will skip" >&2
    fi
    rm -rf "${tmp}"
done <<'LIST'
always-hp always-hp
breaktime breaktime
monks-hotbar-expansion hotbar-expansion
monks-active-tiles monks-active-tiles
monks-bloodsplats monks-bloodsplats
monks-chat-timer monks-chat-timer
monks-combat-details monks-combat-details
monks-common-display monks-common-display
monks-enhanced-journal monks-enhanced-journal
monks-little-details monks-little-details
monks-player-settings monks-player-settings
monks-scene-navigation monks-scene-navigation
monks-sound-enhancements monks-sound-enhancements
monks-tokenbar monks-tokenbar
monks-wall-enhancement monks-wall-enhancement
multiple-document-selection multiple-document-selection
LIST

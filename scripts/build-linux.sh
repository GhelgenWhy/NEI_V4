#!/usr/bin/env bash
set -euo pipefail

BUNDLES="${1:-deb,appimage}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

chmod +x scripts/linux/nei-launcher.sh

echo "[1/3] Installing JS dependencies..."
pnpm install --frozen-lockfile

echo "[2/3] Building release nei-cli..."
cargo build --release -p nei-cli

echo "[3/3] Building Tauri desktop bundles (${BUNDLES})..."
pnpm tauri build --bundles "$BUNDLES"

echo "Built artifacts under target/release/bundle/:"
find target/release/bundle -maxdepth 3 -type f | sort

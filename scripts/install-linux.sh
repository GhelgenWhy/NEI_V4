#!/usr/bin/env bash
set -euo pipefail

REPO="${NEI_REPO:-GhelgenWhy/NEI_V4}"
VERSION="${NEI_VERSION:-latest}"
MODE="auto"
LOCAL_DIR=""

usage() {
  cat <<EOF
NEI v4 unified Linux installer (installs both NEI GUI and nei-cli / nei launcher)

Usage:
  install-linux.sh [options]

Options:
  --version <tag|latest>   Release tag (e.g. v0.2.0) or "latest" (default: latest)
  --repo <owner/repo>      GitHub repository (default: GhelgenWhy/NEI_V4)
  --appimage               Force user-local AppImage + CLI install (~/.local/bin)
  --local-dir <dir>        Install from an already downloaded directory of assets
  -h, --help               Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      VERSION="$2"
      shift 2
      ;;
    --repo)
      REPO="$2"
      shift 2
      ;;
    --appimage)
      MODE="appimage"
      shift
      ;;
    --local-dir)
      LOCAL_DIR="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

ARCH="$(uname -m)"
if [[ "$ARCH" != "x86_64" && "$ARCH" != "amd64" ]]; then
  echo "Warning: release builds currently target x86_64/amd64 (detected: $ARCH)" >&2
fi

if [[ "$MODE" == "auto" ]]; then
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    OS_LIKE="${ID_LIKE:-} ${ID:-}"
  else
    OS_LIKE=""
  fi
  if command -v apt-get >/dev/null 2>&1 || command -v dpkg >/dev/null 2>&1 || [[ "$OS_LIKE" == *debian* || "$OS_LIKE" == *ubuntu* ]]; then
    MODE="deb"
  elif command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1 || command -v rpm >/dev/null 2>&1 || [[ "$OS_LIKE" == *fedora* || "$OS_LIKE" == *rhel* ]]; then
    MODE="rpm"
  else
    MODE="appimage"
  fi
fi

run_priv() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    echo "Error: root privileges (sudo) required to install system packages." >&2
    exit 1
  fi
}

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

fetch_asset() {
  local pattern="$1"
  if [[ -n "$LOCAL_DIR" ]]; then
    local found
    found="$(find "$LOCAL_DIR" -maxdepth 2 -type f -name "$pattern" | head -n 1 || true)"
    if [[ -z "$found" ]]; then
      return 1
    fi
    cp "$found" "$WORKDIR/"
    echo "$WORKDIR/$(basename "$found")"
    return 0
  fi

  local api_url
  if [[ "$VERSION" == "latest" ]]; then
    api_url="https://api.github.com/repos/${REPO}/releases/latest"
  else
    api_url="https://api.github.com/repos/${REPO}/releases/tags/${VERSION}"
  fi

  local release_json
  release_json="$(curl -fsSL "$api_url")"
  local download_url
  download_url="$(printf '%s\n' "$release_json" | grep -Eo '"browser_download_url":[[:space:]]*"[^"]+"' | sed -E 's/.*"([^"]+)"$/\1/' | grep -E "$pattern" | head -n 1 || true)"
  if [[ -z "$download_url" ]]; then
    return 1
  fi
  local out_file="$WORKDIR/$(basename "$download_url")"
  echo "Downloading $(basename "$out_file")..."
  curl -fL "$download_url" -o "$out_file"
  echo "$out_file"
}

echo "Detected install mode: $MODE (repo: $REPO, version: $VERSION)"

case "$MODE" in
  deb)
    PKG="$(fetch_asset '\.(deb)$' || fetch_asset '*.deb' || true)"
    if [[ -z "$PKG" ]]; then
      echo "Could not find .deb release asset; falling back to --appimage or build from source." >&2
      exit 1
    fi
    run_priv apt-get update
    run_priv apt-get install -y "$PKG"
    echo "Installed NEI GUI (/usr/bin/nei-desktop), launcher (/usr/bin/nei), and CLI (/usr/bin/nei-cli)."
    ;;
  rpm)
    PKG="$(fetch_asset '\.(rpm)$' || fetch_asset '*.rpm' || true)"
    if [[ -z "$PKG" ]]; then
      echo "Could not find .rpm release asset." >&2
      exit 1
    fi
    if command -v dnf >/dev/null 2>&1; then
      run_priv dnf install -y "$PKG"
    elif command -v yum >/dev/null 2>&1; then
      run_priv yum install -y "$PKG"
    else
      run_priv rpm -Uvh "$PKG"
    fi
    echo "Installed NEI GUI (/usr/bin/nei-desktop), launcher (/usr/bin/nei), and CLI (/usr/bin/nei-cli)."
    ;;
  appimage)
    APPIMG="$(fetch_asset '\.AppImage$' || fetch_asset '*.AppImage' || true)"
    CLITAR="$(fetch_asset 'nei-cli-linux-x86_64\.tar\.gz$' || fetch_asset 'nei-cli-linux-*.tar.gz' || true)"
    if [[ -z "$APPIMG" || -z "$CLITAR" ]]; then
      echo "Could not find AppImage or nei-cli tarball assets." >&2
      exit 1
    fi
    BIN_DIR="$HOME/.local/bin"
    APP_DIR="$HOME/.local/share/applications"
    mkdir -p "$BIN_DIR" "$APP_DIR"
    install -m 755 "$APPIMG" "$BIN_DIR/nei-desktop.AppImage"
    tar -xzf "$CLITAR" -C "$BIN_DIR"
    chmod +x "$BIN_DIR/nei-cli"
    cat > "$BIN_DIR/nei" <<'LAUNCHER'
#!/usr/bin/env sh
exec "$HOME/.local/bin/nei-desktop.AppImage" "$@"
LAUNCHER
    chmod +x "$BIN_DIR/nei"
    cat > "$APP_DIR/nei.desktop" <<DESKTOP
[Desktop Entry]
Name=NEI
Comment=Personal Knowledge & Execution Graph
Exec=$BIN_DIR/nei-desktop.AppImage %U
Terminal=false
Type=Application
Categories=Office;Utility;
DESKTOP
    echo "Installed NEI AppImage, nei launcher, and nei-cli to $BIN_DIR"
    ;;
esac

if command -v nei-cli >/dev/null 2>&1; then
  echo "Verified CLI: $(nei-cli --version)"
else
  echo "Note: ensure ~/.local/bin is in your PATH if installed in AppImage mode."
fi

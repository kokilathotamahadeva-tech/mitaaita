#!/usr/bin/env bash
set -euo pipefail

REPO="kokilathotamahadeva-tech/mitaaita"
VERSION="${MITA_VERSION:-1.2.0-beta.1}"

OS="$(uname -s)"
if [ "$OS" != "Darwin" ]; then
  echo "❌ 此脚本仅适用于 macOS（当前系统：$OS）。Linux 请使用 scripts/install-linux.sh。"
  exit 1
fi

RAW_ARCH="$(uname -m)"
if [ "$RAW_ARCH" = "arm64" ]; then
  ARCH="arm64"
else
  ARCH="x64"
fi

ARCHIVE="Mita-Detector-macOS-${ARCH}-v${VERSION}.tar.gz"
URL="https://github.com/${REPO}/releases/download/v${VERSION}/${ARCHIVE}"

echo "=================================================="
echo "  米塔检测 (Mita Detector) v${VERSION} macOS 安装程序"
echo "  架构: macOS ${ARCH} | 官网: https://compare.mitaaita.com/"
echo "=================================================="

TMP_DIR="$(mktemp -d /tmp/mita-detector-install.XXXXXX)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

echo "⬇️  正在下载 ${ARCHIVE} ..."
curl -fL --progress-bar "$URL" -o "${TMP_DIR}/${ARCHIVE}"

echo "📦 正在解压米塔检测.app ..."
tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR"

SRC_APP="$(find "$TMP_DIR" -maxdepth 3 -name '米塔检测.app' -type d | head -n 1 || true)"
if [ -z "$SRC_APP" ]; then
  echo "❌ 未在压缩包中找到 米塔检测.app"
  exit 1
fi

if [ -w "/Applications" ]; then
  TARGET_DIR="/Applications"
else
  TARGET_DIR="$HOME/Applications"
  mkdir -p "$TARGET_DIR"
fi

TARGET_APP="${TARGET_DIR}/米塔检测.app"
echo "📂 正在安装至 ${TARGET_APP} ..."
rm -rf "$TARGET_APP"
cp -R "$SRC_APP" "$TARGET_APP"

# Remove Gatekeeper quarantine flag for unsigned beta build
xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true

echo "✅ 安装完成！正在启动米塔检测..."
open "$TARGET_APP"
echo "💡 下次可直接从「应用程序」或 Spotlight 搜索「米塔检测」启动。"

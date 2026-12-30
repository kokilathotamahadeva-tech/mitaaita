#!/usr/bin/env bash
set -euo pipefail

REPO="kokilathotamahadeva-tech/mitaaita"
VERSION="${MITA_VERSION:-1.2.0-beta.1}"

OS="$(uname -s)"
if [ "$OS" != "Linux" ]; then
  echo "❌ 此脚本仅适用于 Linux（当前系统：$OS）。macOS 请使用 scripts/install-macos.sh。"
  exit 1
fi

RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  x86_64|amd64) ARCH="x64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *)
    echo "❌ 暂不支持的 CPU 架构：$RAW_ARCH（当前支持 x86_64 / arm64）"
    exit 1
    ;;
esac

ARCHIVE="Mita-Detector-Linux-${ARCH}-v${VERSION}.tar.gz"
URL="https://github.com/${REPO}/releases/download/v${VERSION}/${ARCHIVE}"

echo "=================================================="
echo "  米塔检测 (Mita Detector) v${VERSION} Linux 一键安装"
echo "  架构: Linux ${ARCH} | 官网: https://compare.mitaaita.com/"
echo "=================================================="

TMP_DIR="$(mktemp -d /tmp/mita-detector-install.XXXXXX)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

echo "⬇️  正在下载 ${ARCHIVE} ..."
if command -v curl >/dev/null 2>&1; then
  curl -fL --progress-bar "$URL" -o "${TMP_DIR}/${ARCHIVE}"
elif command -v wget >/dev/null 2>&1; then
  wget -q --show-progress "$URL" -O "${TMP_DIR}/${ARCHIVE}"
else
  echo "❌ 需要 curl 或 wget 来下载安装包。"
  exit 1
fi

echo "📦 正在解压..."
tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR"

EXTRACTED="$(find "$TMP_DIR" -maxdepth 2 -name 'install-user.sh' -type f | head -n 1 || true)"
if [ -z "$EXTRACTED" ]; then
  echo "❌ 安装包结构异常，未找到 install-user.sh"
  exit 1
fi

bash "$EXTRACTED" --launch

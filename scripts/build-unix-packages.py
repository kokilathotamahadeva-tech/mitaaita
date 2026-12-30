#!/usr/bin/env python3
"""
Cross-platform packager for 米塔检测 (Mita Detector):
Builds zero-dependency macOS (arm64 + x64) .tar.gz app bundles and
Linux (x64 + arm64) .deb + portable .tar.gz packages with official Node.js LTS binaries,
strict POSIX permissions, LF line endings, and full binary/archive integrity verification.
"""

import argparse
import hashlib
import io
import json
import os
import re
import struct
import sys
import tarfile
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = ROOT.parent / "release"
DEFAULT_NODE_CACHE = ROOT.parent / "_node_cache"
DEFAULT_NODE_VERSION = "v22.24.0"
DEFAULT_REPO = "kokilathotamahadeva-tech/mitaaita"
FIXED_MTIME = int(time.time())

APP_DIRS = ["src", "public", "engine", "scripts"]
APP_FILES = ["package.json", "update-config.json", "LICENSE", "README.md"]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest().lower()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def md5_bytes(data: bytes) -> str:
    return hashlib.md5(data).hexdigest().lower()


def to_lf_bytes(text: str) -> bytes:
    return text.replace("\r\n", "\n").replace("\r", "\n").encode("utf-8")


def download_file(url: str, dest: Path):
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "MitaDetector-Packager/1.2"})
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp, "wb") as out:
        while True:
            buf = resp.read(256 * 1024)
            if not buf:
                break
            out.write(buf)
    os.replace(tmp, dest)


def fetch_node_shasums(node_ver: str, cache_dir: Path) -> dict[str, str]:
    sums_path = cache_dir / f"SHASUMS256-{node_ver}.txt"
    if not sums_path.exists():
        url = f"https://nodejs.org/dist/{node_ver}/SHASUMS256.txt"
        print(f"[node] Fetching {url} ...")
        download_file(url, sums_path)
    out = {}
    for line in sums_path.read_text("utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            out[parts[1]] = parts[0].lower()
    return out


def verify_native_node_binary(node_bytes: bytes, platform: str, arch: str):
    if len(node_bytes) < 10 * 1024 * 1024:
        raise RuntimeError(f"Node binary unexpectedly small ({len(node_bytes)} bytes) for {platform}-{arch}")
    if platform == "darwin":
        magic, cputype = struct.unpack("<II", node_bytes[:8])
        if magic != 0xFEEDFACF:
            raise RuntimeError(f"Invalid Mach-O 64-bit magic for darwin-{arch}: 0x{magic:08x}")
        expected_cpu = 0x0100000C if arch == "arm64" else 0x01000007
        if cputype != expected_cpu:
            raise RuntimeError(f"Unexpected Mach-O cputype for darwin-{arch}: 0x{cputype:08x}")
    elif platform == "linux":
        if node_bytes[:4] != b"\x7fELF" or node_bytes[4] != 2:
            raise RuntimeError(f"Invalid ELF64 header for linux-{arch}")
        e_machine = struct.unpack("<H", node_bytes[18:20])[0]
        expected_mach = 0xB7 if arch == "arm64" else 0x3E
        if e_machine != expected_mach:
            raise RuntimeError(f"Unexpected ELF e_machine for linux-{arch}: 0x{e_machine:x}")


def get_official_node_binary(node_ver: str, platform: str, arch: str, cache_dir: Path, shasums: dict[str, str]) -> bytes:
    bin_cache = cache_dir / f"node-{node_ver}-{platform}-{arch}"
    if bin_cache.exists():
        data = bin_cache.read_bytes()
        verify_native_node_binary(data, platform, arch)
        print(f"[node] Using cached {bin_cache.name} ({len(data)/1048576:.1f} MB)")
        return data

    fname = f"node-{node_ver}-{platform}-{arch}.tar.gz"
    tar_path = cache_dir / fname
    expected_sha = shasums.get(fname, "")
    if not expected_sha:
        raise RuntimeError(f"{fname} not found in Node.js {node_ver} SHASUMS256.txt")

    if not tar_path.exists() or sha256_file(tar_path) != expected_sha:
        url = f"https://nodejs.org/dist/{node_ver}/{fname}"
        print(f"[node] Downloading {url} ...")
        download_file(url, tar_path)
        actual_sha = sha256_file(tar_path)
        if actual_sha != expected_sha:
            raise RuntimeError(f"SHA-256 mismatch for {fname}: expected {expected_sha}, got {actual_sha}")

    print(f"[node] Extracting bin/node from {fname} ...")
    target_suffix = "/bin/node"
    with tarfile.open(tar_path, "r:gz") as tf:
        for member in tf.getmembers():
            if member.isfile() and member.name.endswith(target_suffix):
                fobj = tf.extractfile(member)
                assert fobj is not None
                node_bytes = fobj.read()
                verify_native_node_binary(node_bytes, platform, arch)
                bin_cache.write_bytes(node_bytes)
                print(f"[node] Verified native {platform}-{arch} binary ({len(node_bytes)/1048576:.1f} MB)")
                return node_bytes
    raise RuntimeError(f"bin/node not found inside {fname}")


def collect_app_files() -> list[tuple[str, bytes, int]]:
    """Collect clean application source files (strictly excluding data/, .git/, node_modules/)."""
    items: list[tuple[str, bytes, int]] = []
    for rel in APP_FILES:
        p = ROOT / rel
        if p.is_file():
            data = p.read_bytes()
            if rel.endswith((".json", ".md", ".txt")) or rel == "LICENSE":
                data = data.replace(b"\r\n", b"\n")
            items.append((rel, data, 0o644))

    for sub in APP_DIRS:
        base = ROOT / sub
        if not base.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = sorted(d for d in dirnames if d not in ("data", ".git", "node_modules", "__pycache__"))
            for fn in sorted(filenames):
                if fn.endswith((".ps1", ".exe", ".ico")):
                    continue
                fp = Path(dirpath) / fn
                rel = fp.relative_to(ROOT).as_posix()
                data = fp.read_bytes()
                mode = 0o755 if fn.endswith(".sh") else 0o644
                if fn.endswith((".mjs", ".js", ".html", ".css", ".json", ".sh", ".txt", ".md")):
                    data = data.replace(b"\r\n", b"\n")
                items.append((rel, data, mode))
    return items


def add_dir_hierarchy(tf: tarfile.TarFile, seen_dirs: set[str], rel_path: str, uid=0, gid=0, uname="root", gname="root"):
    parts = [p for p in rel_path.split("/") if p and p != "."]
    prefix = "./" if rel_path.startswith("./") else ""
    acc = ""
    for part in parts[:-1]:
        acc = f"{acc}/{part}" if acc else f"{prefix}{part}"
        if acc not in seen_dirs:
            ti = tarfile.TarInfo(name=acc)
            ti.type = tarfile.DIRTYPE
            ti.mode = 0o755
            ti.uid = uid
            ti.gid = gid
            ti.uname = uname
            ti.gname = gname
            ti.mtime = FIXED_MTIME
            tf.addfile(ti)
            seen_dirs.add(acc)


def add_bytes_to_tar(tf: tarfile.TarFile, seen_dirs: set[str], name: str, data: bytes, mode: int = 0o644, uid=0, gid=0, uname="root", gname="root"):
    add_dir_hierarchy(tf, seen_dirs, name, uid, gid, uname, gname)
    ti = tarfile.TarInfo(name=name)
    ti.type = tarfile.REGTYPE
    ti.size = len(data)
    ti.mode = mode
    ti.uid = uid
    ti.gid = gid
    ti.uname = uname
    ti.gname = gname
    ti.mtime = FIXED_MTIME
    tf.addfile(ti, io.BytesIO(data))


def add_symlink_to_tar(tf: tarfile.TarFile, seen_dirs: set[str], name: str, linkname: str, uid=0, gid=0, uname="root", gname="root"):
    add_dir_hierarchy(tf, seen_dirs, name, uid, gid, uname, gname)
    ti = tarfile.TarInfo(name=name)
    ti.type = tarfile.SYMTYPE
    ti.linkname = linkname
    ti.mode = 0o777
    ti.uid = uid
    ti.gid = gid
    ti.uname = uname
    ti.gname = gname
    ti.mtime = FIXED_MTIME
    tf.addfile(ti)


# ============================================================
# macOS App Bundle Builder (arm64 / x64)
# ============================================================

def make_macos_info_plist(version: str) -> bytes:
    short_ver = version.split("-")[0]
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>米塔检测</string>
  <key>CFBundleExecutable</key>
  <string>mita-detector</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.mitaaita.detector</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>米塔检测</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>{version}</string>
  <key>CFBundleVersion</key>
  <string>{short_ver}</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
"""
    return to_lf_bytes(xml)


MACOS_LAUNCHER_SH = """#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RES_DIR="$(cd "${SCRIPT_DIR}/../Resources" && pwd)"
APP_ROOT="${RES_DIR}/app"
NODE_BIN="${RES_DIR}/runtime/node"

export MODELDIAL_DATA_DIR="${MODELDIAL_DATA_DIR:-$HOME/Library/Application Support/MitaDetector}"
mkdir -p "$MODELDIAL_DATA_DIR"

PORT_FILE="${MODELDIAL_DATA_DIR}/active-port.txt"
PID_FILE="${MODELDIAL_DATA_DIR}/server.pid"
LOG_FILE="${MODELDIAL_DATA_DIR}/server.log"

read_active_port() {
  if [ -f "$PORT_FILE" ]; then
    local p
    p="$(tr -dc '0-9' < "$PORT_FILE" 2>/dev/null || true)"
    if [ -n "$p" ]; then echo "$p"; return; fi
  fi
  echo "18920"
}

is_alive() {
  local p="$1"
  curl -sf --max-time 1 "http://127.0.0.1:${p}/api/startup-status" >/dev/null 2>&1
}

open_app_window() {
  local url="$1"
  local profile_dir="${MODELDIAL_DATA_DIR}/app-window-profile"
  mkdir -p "$profile_dir"
  local browsers=(
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
    "/Applications/Chromium.app/Contents/MacOS/Chromium"
  )
  for b in "${browsers[@]}"; do
    if [ -x "$b" ]; then
      nohup "$b" --app="$url" --user-data-dir="$profile_dir" --window-size=1280,820 </dev/null >/dev/null 2>&1 &
      return 0
    fi
  done
  open "$url" >/dev/null 2>&1 || true
}

if [ "${1:-}" = "--stop" ]; then
  if [ -f "$PID_FILE" ]; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    rm -f "$PID_FILE"
  fi
  exit 0
fi

# Single-instance fast path
EXISTING_PORT="$(read_active_port)"
if is_alive "$EXISTING_PORT"; then
  if [ "${1:-}" != "--no-browser" ]; then
    open_app_window "http://127.0.0.1:${EXISTING_PORT}"
  fi
  exit 0
fi

# Start detached supervisor loop supporting hot-update exit code 42
(
  cd "$APP_ROOT"
  while true; do
    "$NODE_BIN" "${APP_ROOT}/src/server.mjs" >>"$LOG_FILE" 2>&1 &
    CHILD_PID=$!
    echo "$CHILD_PID" > "$PID_FILE"
    set +e
    wait "$CHILD_PID"
    CODE=$?
    set -e
    if [ "$CODE" -eq 42 ]; then
      sleep 1
      continue
    fi
    rm -f "$PID_FILE"
    break
  done
) </dev/null >/dev/null 2>&1 &

# Wait up to 20s for local server to be ready
READY_PORT=""
for _ in $(seq 1 80); do
  P="$(read_active_port)"
  if is_alive "$P"; then
    READY_PORT="$P"
    break
  fi
  sleep 0.2
done

if [ -n "$READY_PORT" ]; then
  if [ "${1:-}" != "--no-browser" ]; then
    open_app_window "http://127.0.0.1:${READY_PORT}"
  fi
else
  osascript -e 'display dialog "米塔检测本地服务启动超时，请查看 ~/Library/Application Support/MitaDetector/server.log" buttons {"确定"} with icon stop with title "米塔检测"' >/dev/null 2>&1 || true
  exit 1
fi
"""


MACOS_INSTALL_COMMAND = """#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC_APP="${HERE}/米塔检测.app"

if [ ! -d "$SRC_APP" ]; then
  echo "❌ 未在当前目录找到 米塔检测.app"
  exit 1
fi

if [ -w "/Applications" ]; then
  DEST="/Applications/米塔检测.app"
else
  mkdir -p "$HOME/Applications"
  DEST="$HOME/Applications/米塔检测.app"
fi

echo "📂 正在将「米塔检测.app」安装至 ${DEST} ..."
rm -rf "$DEST"
cp -R "$SRC_APP" "$DEST"
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true

echo "✅ 安装完成！正在打开米塔检测..."
echo "🔗 官方 AI 模型对比站: https://compare.mitaaita.com/"
open "$DEST"
"""


def make_macos_readme(version: str, arch: str) -> bytes:
    arch_label = "Apple Silicon (M1/M2/M3/M4)" if arch == "arm64" else "Intel x64"
    text = f"""米塔检测 (Mita Detector) v{version} - macOS {arch_label} 内测版
官方 AI 模型对比站: https://compare.mitaaita.com/
GitHub 仓库: https://github.com/{DEFAULT_REPO}

【安装与启动方式】
1. 推荐方式：双击本目录下的「安装到应用程序.command」，脚本会自动把「米塔检测.app」复制到 /Applications、自动解除内测版未签名隔离属性并直接启动。
2. 手动方式：将「米塔检测.app」拖入「应用程序 (Applications)」文件夹；若首次双击提示“无法验证开发者”，右键「米塔检测.app」选择「打开」，或在终端运行：
   xattr -dr com.apple.quarantine /Applications/米塔检测.app

【数据存放与卸载】
- 本地 SQLite 索引库与配置存放在：~/Library/Application Support/MitaDetector
- 停止后台服务：/Applications/米塔检测.app/Contents/MacOS/mita-detector --stop
- 卸载：删除 /Applications/米塔检测.app 即可（如需清理记录，同时删除上述数据目录）。
- 零依赖：已内置官方 Apple 签名 Node.js LTS 运行时，无需本机安装 Node.js。
"""
    return to_lf_bytes(text)


def build_macos_package(version: str, arch: str, node_bytes: bytes, app_files: list[tuple[str, bytes, int]], icns_bytes: bytes, out_dir: Path) -> Path:
    out_path = out_dir / f"Mita-Detector-macOS-{arch}-v{version}.tar.gz"
    top = f"Mita-Detector-macOS-{arch}"
    app_bundle = f"{top}/米塔检测.app"
    seen: set[str] = set()

    with tarfile.open(out_path, "w:gz", format=tarfile.GNU_FORMAT, compresslevel=6) as tf:
        add_bytes_to_tar(tf, seen, f"{app_bundle}/Contents/Info.plist", make_macos_info_plist(version), 0o644)
        add_bytes_to_tar(tf, seen, f"{app_bundle}/Contents/MacOS/mita-detector", to_lf_bytes(MACOS_LAUNCHER_SH), 0o755)
        add_bytes_to_tar(tf, seen, f"{app_bundle}/Contents/Resources/AppIcon.icns", icns_bytes, 0o644)
        add_bytes_to_tar(tf, seen, f"{app_bundle}/Contents/Resources/runtime/node", node_bytes, 0o755)
        for rel, data, mode in app_files:
            add_bytes_to_tar(tf, seen, f"{app_bundle}/Contents/Resources/app/{rel}", data, mode)
        add_bytes_to_tar(tf, seen, f"{top}/安装到应用程序.command", to_lf_bytes(MACOS_INSTALL_COMMAND), 0o755)
        add_bytes_to_tar(tf, seen, f"{top}/使用说明.txt", make_macos_readme(version, arch), 0o644)

    verify_macos_tarball(out_path, arch)
    print(f"[macos-{arch}] Built & verified: {out_path.name} ({out_path.stat().st_size/1048576:.2f} MB)")
    return out_path


def verify_macos_tarball(tar_path: Path, arch: str):
    required = {
        f"Mita-Detector-macOS-{arch}/米塔检测.app/Contents/Info.plist": False,
        f"Mita-Detector-macOS-{arch}/米塔检测.app/Contents/MacOS/mita-detector": True,
        f"Mita-Detector-macOS-{arch}/米塔检测.app/Contents/Resources/runtime/node": True,
        f"Mita-Detector-macOS-{arch}/米塔检测.app/Contents/Resources/AppIcon.icns": False,
        f"Mita-Detector-macOS-{arch}/米塔检测.app/Contents/Resources/app/src/server.mjs": False,
        f"Mita-Detector-macOS-{arch}/安装到应用程序.command": True,
    }
    found = {}
    with tarfile.open(tar_path, "r:gz") as tf:
        for m in tf.getmembers():
            if "/data/" in f"/{m.name}/" and "/engine/fingerprint-v1/data/" not in f"/{m.name}/":
                raise RuntimeError(f"Privacy leak! Unexpected user data file in {tar_path.name}: {m.name}")
            if m.name in required:
                found[m.name] = m
                if required[m.name] and (m.mode & 0o111) == 0:
                    raise RuntimeError(f"Missing +x executable bit on {m.name} in {tar_path.name}")
                if m.name.endswith(("mita-detector", ".command")):
                    raw = tf.extractfile(m).read()
                    if b"\r" in raw:
                        raise RuntimeError(f"CRLF detected in Unix script {m.name}")
                elif m.name.endswith("Info.plist"):
                    ET.fromstring(tf.extractfile(m).read())
                elif m.name.endswith("AppIcon.icns"):
                    raw = tf.extractfile(m).read()
                    if raw[:4] != b"icns":
                        raise RuntimeError("Invalid .icns magic header")
    missing = [k for k in required if k not in found]
    if missing:
        raise RuntimeError(f"Missing required entries in {tar_path.name}: {missing}")


# ============================================================
# Linux Portable .tar.gz + Debian/Ubuntu .deb Builder
# ============================================================

LINUX_LAUNCHER_SH = """#!/usr/bin/env bash
set -euo pipefail

SELF_PATH="$(readlink -f "$0" 2>/dev/null || realpath "$0" 2>/dev/null || echo "$0")"
BASE_DIR="$(cd "$(dirname "$SELF_PATH")/.." && pwd)"
APP_ROOT="${BASE_DIR}/app"
NODE_BIN="${BASE_DIR}/runtime/node"

export MODELDIAL_DATA_DIR="${MODELDIAL_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mita-detector}"
mkdir -p "$MODELDIAL_DATA_DIR"

PORT_FILE="${MODELDIAL_DATA_DIR}/active-port.txt"
PID_FILE="${MODELDIAL_DATA_DIR}/server.pid"
LOG_FILE="${MODELDIAL_DATA_DIR}/server.log"

read_active_port() {
  if [ -f "$PORT_FILE" ]; then
    local p
    p="$(tr -dc '0-9' < "$PORT_FILE" 2>/dev/null || true)"
    if [ -n "$p" ]; then echo "$p"; return; fi
  fi
  echo "18920"
}

is_alive() {
  local p="$1"
  if command -v curl >/dev/null 2>&1; then
    curl -sf --max-time 1 "http://127.0.0.1:${p}/api/startup-status" >/dev/null 2>&1
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- --timeout=1 "http://127.0.0.1:${p}/api/startup-status" >/dev/null 2>&1
  else
    "$NODE_BIN" -e "fetch('http://127.0.0.1:${p}/api/startup-status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
  fi
}

open_app_window() {
  local url="$1"
  if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
    echo "🌐 米塔检测已启动（无图形界面模式）：${url}"
    return 0
  fi
  local profile_dir="${MODELDIAL_DATA_DIR}/app-window-profile"
  mkdir -p "$profile_dir"
  for b in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge microsoft-edge-stable brave-browser; do
    if command -v "$b" >/dev/null 2>&1; then
      nohup "$b" --app="$url" --user-data-dir="$profile_dir" --window-size=1280,820 </dev/null >/dev/null 2>&1 &
      return 0
    fi
  done
  if command -v xdg-open >/dev/null 2>&1; then
    nohup xdg-open "$url" </dev/null >/dev/null 2>&1 &
  else
    echo "🌐 请在浏览器打开：${url}"
  fi
}

NO_BROWSER=0
for arg in "$@"; do
  case "$arg" in
    --stop)
      if [ -f "$PID_FILE" ]; then
        kill "$(cat "$PID_FILE")" 2>/dev/null || true
        rm -f "$PID_FILE"
        echo "✅ 米塔检测后台服务已停止。"
      else
        echo "ℹ️  未发现运行中的米塔检测服务。"
      fi
      exit 0
      ;;
    --no-browser|--headless)
      NO_BROWSER=1
      ;;
  esac
done

EXISTING_PORT="$(read_active_port)"
if is_alive "$EXISTING_PORT"; then
  echo "✅ 米塔检测运行中：http://127.0.0.1:${EXISTING_PORT}"
  if [ "$NO_BROWSER" -eq 0 ]; then
    open_app_window "http://127.0.0.1:${EXISTING_PORT}"
  fi
  exit 0
fi

(
  cd "$APP_ROOT"
  while true; do
    "$NODE_BIN" "${APP_ROOT}/src/server.mjs" >>"$LOG_FILE" 2>&1 &
    CHILD_PID=$!
    echo "$CHILD_PID" > "$PID_FILE"
    set +e
    wait "$CHILD_PID"
    CODE=$?
    set -e
    if [ "$CODE" -eq 42 ]; then
      sleep 1
      continue
    fi
    rm -f "$PID_FILE"
    break
  done
) </dev/null >/dev/null 2>&1 &

READY_PORT=""
for _ in $(seq 1 80); do
  P="$(read_active_port)"
  if is_alive "$P"; then
    READY_PORT="$P"
    break
  fi
  sleep 0.2
done

if [ -n "$READY_PORT" ]; then
  echo "✅ 米塔检测已就绪：http://127.0.0.1:${READY_PORT}"
  if [ "$NO_BROWSER" -eq 0 ]; then
    open_app_window "http://127.0.0.1:${READY_PORT}"
  fi
else
  echo "❌ 启动超时，请查看日志：${LOG_FILE}" >&2
  exit 1
fi
"""

LINUX_START_SH = """#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
exec "${HERE}/bin/mita-detector" "$@"
"""

LINUX_INSTALL_USER_SH = """#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/mita-detector-app"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps"

echo "📂 正在免 root 安装「米塔检测」至 ${INSTALL_DIR} ..."
mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APPS_DIR" "$ICON_DIR"

# Stop existing instance if running
if [ -x "${INSTALL_DIR}/bin/mita-detector" ]; then
  "${INSTALL_DIR}/bin/mita-detector" --stop >/dev/null 2>&1 || true
fi

rm -rf "${INSTALL_DIR}/app" "${INSTALL_DIR}/runtime" "${INSTALL_DIR}/bin"
cp -R "${HERE}/app" "${INSTALL_DIR}/app"
cp -R "${HERE}/runtime" "${INSTALL_DIR}/runtime"
cp -R "${HERE}/bin" "${INSTALL_DIR}/bin"
chmod +x "${INSTALL_DIR}/runtime/node" "${INSTALL_DIR}/bin/mita-detector"

ln -sf "${INSTALL_DIR}/bin/mita-detector" "${BIN_DIR}/mita-detector"
if [ -f "${HERE}/mita-detector.png" ]; then
  cp "${HERE}/mita-detector.png" "${ICON_DIR}/mita-detector.png"
fi

cat > "${APPS_DIR}/mita-detector.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=米塔检测
Name[en]=Mita Detector
Comment=本地多厂商 AI 降智检测与 90 模型 WASM 指纹实测
Comment[en]=Local AI Downgrade & Model Fingerprint Detector
Exec=${INSTALL_DIR}/bin/mita-detector
Icon=mita-detector
Terminal=false
Categories=Development;Utility;
StartupNotify=true
EOF

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true

echo "✅ 安装完成！"
echo "   命令行启动: mita-detector (若提示未找到，请确保 ~/.local/bin 在 PATH 中)"
echo "   桌面菜单: 搜索「米塔检测」即可打开"
echo "   官方对比站: https://compare.mitaaita.com/"

if [ "${1:-}" = "--launch" ]; then
  "${INSTALL_DIR}/bin/mita-detector"
fi
"""

LINUX_DESKTOP_ENTRY = """[Desktop Entry]
Type=Application
Name=米塔检测
Name[en]=Mita Detector
Comment=本地多厂商 AI 降智检测与 90 模型 WASM 指纹实测
Comment[en]=Local AI Downgrade & Model Fingerprint Detector
Exec=/usr/local/bin/mita-detector
Icon=mita-detector
Terminal=false
Categories=Development;Utility;
StartupNotify=true
"""


def make_linux_readme(version: str, arch: str) -> bytes:
    text = f"""米塔检测 (Mita Detector) v{version} - Linux ({arch}) 内测版
官方 AI 模型对比站: https://compare.mitaaita.com/
GitHub 仓库: https://github.com/{DEFAULT_REPO}

【快速启动（解压即用，零依赖）】
  ./start.sh

【免 sudo 安装到当前用户桌面菜单与 ~/.local/bin】
  ./install-user.sh --launch

【命令行常用参数】
  mita-detector              # 启动服务并打开应用窗口
  mita-detector --no-browser # 仅启动本地 HTTP 服务（适合远程/无图形环境）
  mita-detector --stop       # 停止后台服务

【数据目录】
  ~/.local/share/mita-detector/modeldial-cache.sqlite
"""
    return to_lf_bytes(text)


def build_linux_tarball(version: str, arch: str, node_bytes: bytes, app_files: list[tuple[str, bytes, int]], png_bytes: bytes, out_dir: Path) -> Path:
    out_path = out_dir / f"Mita-Detector-Linux-{arch}-v{version}.tar.gz"
    top = f"Mita-Detector-Linux-{arch}"
    seen: set[str] = set()

    with tarfile.open(out_path, "w:gz", format=tarfile.GNU_FORMAT, compresslevel=6) as tf:
        add_bytes_to_tar(tf, seen, f"{top}/runtime/node", node_bytes, 0o755)
        add_bytes_to_tar(tf, seen, f"{top}/bin/mita-detector", to_lf_bytes(LINUX_LAUNCHER_SH), 0o755)
        add_bytes_to_tar(tf, seen, f"{top}/start.sh", to_lf_bytes(LINUX_START_SH), 0o755)
        add_bytes_to_tar(tf, seen, f"{top}/install-user.sh", to_lf_bytes(LINUX_INSTALL_USER_SH), 0o755)
        add_bytes_to_tar(tf, seen, f"{top}/mita-detector.png", png_bytes, 0o644)
        add_bytes_to_tar(tf, seen, f"{top}/README-Linux.txt", make_linux_readme(version, arch), 0o644)
        for rel, data, mode in app_files:
            add_bytes_to_tar(tf, seen, f"{top}/app/{rel}", data, mode)

    verify_linux_tarball(out_path, arch)
    print(f"[linux-{arch}] Built & verified portable: {out_path.name} ({out_path.stat().st_size/1048576:.2f} MB)")
    return out_path


def verify_linux_tarball(tar_path: Path, arch: str):
    top = f"Mita-Detector-Linux-{arch}"
    required = {
        f"{top}/runtime/node": True,
        f"{top}/bin/mita-detector": True,
        f"{top}/start.sh": True,
        f"{top}/install-user.sh": True,
        f"{top}/app/src/server.mjs": False,
    }
    found = set()
    with tarfile.open(tar_path, "r:gz") as tf:
        for m in tf.getmembers():
            if "/data/" in f"/{m.name}/" and "/engine/fingerprint-v1/data/" not in f"/{m.name}/":
                raise RuntimeError(f"Privacy leak in {tar_path.name}: {m.name}")
            if m.name in required:
                found.add(m.name)
                if required[m.name] and (m.mode & 0o111) == 0:
                    raise RuntimeError(f"Missing +x on {m.name}")
                if m.name.endswith((".sh", "mita-detector")):
                    if b"\r" in tf.extractfile(m).read():
                        raise RuntimeError(f"CRLF found in {m.name}")
    missing = [k for k in required if k not in found]
    if missing:
        raise RuntimeError(f"Missing entries in {tar_path.name}: {missing}")


def ar_entry(name: str, data: bytes) -> bytes:
    header = (
        f"{name:<16}"
        f"{FIXED_MTIME:<12}"
        f"{'0':<6}"
        f"{'0':<6}"
        f"{'100644':<8}"
        f"{len(data):<10}"
        "`\n"
    ).encode("ascii")
    assert len(header) == 60, f"AR header must be 60 bytes, got {len(header)}"
    pad = b"\n" if (len(data) % 2 == 1) else b""
    return header + data + pad


def build_linux_deb(version: str, arch: str, node_bytes: bytes, app_files: list[tuple[str, bytes, int]], png_bytes: bytes, out_dir: Path) -> Path:
    deb_arch = "amd64" if arch == "x64" else "arm64"
    # Debian policy: prerelease uses ~ so 1.2.0~beta.1 < 1.2.0
    deb_ver = re.sub(r"-([a-zA-Z0-9.+]+)$", r"~\1", version)
    out_path = out_dir / f"Mita-Detector-Linux-{arch}-v{version}.deb"

    # 1. Build data.tar.gz & compute md5sums + installed size
    data_buf = io.BytesIO()
    seen_data: set[str] = set()
    md5_lines: list[str] = []
    total_bytes = 0

    def add_deb_file(rel_no_dot: str, content: bytes, mode: int):
        nonlocal total_bytes
        add_bytes_to_tar(tf_data, seen_data, f"./{rel_no_dot}", content, mode)
        md5_lines.append(f"{md5_bytes(content)}  {rel_no_dot}")
        total_bytes += len(content)

    with tarfile.open(fileobj=data_buf, mode="w:gz", format=tarfile.GNU_FORMAT, compresslevel=6) as tf_data:
        add_deb_file("opt/mita-detector/runtime/node", node_bytes, 0o755)
        add_deb_file("opt/mita-detector/bin/mita-detector", to_lf_bytes(LINUX_LAUNCHER_SH), 0o755)
        for rel, content, mode in app_files:
            add_deb_file(f"opt/mita-detector/app/{rel}", content, mode)
        add_deb_file("usr/share/applications/mita-detector.desktop", to_lf_bytes(LINUX_DESKTOP_ENTRY), 0o644)
        add_deb_file("usr/share/icons/hicolor/256x256/apps/mita-detector.png", png_bytes, 0o644)
        add_symlink_to_tar(tf_data, seen_data, "./usr/local/bin/mita-detector", "/opt/mita-detector/bin/mita-detector")

    data_tar_gz = data_buf.getvalue()
    installed_kb = max(1, (total_bytes + 1023) // 1024)

    # 2. Build control.tar.gz
    control_text = (
        f"Package: mita-detector\n"
        f"Version: {deb_ver}\n"
        f"Section: utils\n"
        f"Priority: optional\n"
        f"Architecture: {deb_arch}\n"
        f"Installed-Size: {installed_kb}\n"
        f"Maintainer: Mita Detector <https://compare.mitaaita.com/>\n"
        f"Homepage: https://compare.mitaaita.com/\n"
        f"Description: Mita Detector (米塔检测) - Local AI Downgrade & Fingerprint Detector\n"
        f" Local multi-vendor AI downgrade detector, conversation health analyzer,\n"
        f" token usage tracker, and 90-model offline WASM fingerprint verifier\n"
        f" for Codex, Antigravity, Claude Code, Cursor, Gemini CLI, and Cline.\n"
    )
    postinst_text = (
        "#!/bin/sh\n"
        "set -e\n"
        "chmod 755 /opt/mita-detector/bin/mita-detector /opt/mita-detector/runtime/node || true\n"
        "if command -v update-desktop-database >/dev/null 2>&1; then\n"
        "  update-desktop-database /usr/share/applications >/dev/null 2>&1 || true\n"
        "fi\n"
        "if command -v gtk-update-icon-cache >/dev/null 2>&1; then\n"
        "  gtk-update-icon-cache -f -t /usr/share/icons/hicolor >/dev/null 2>&1 || true\n"
        "fi\n"
        "exit 0\n"
    )
    postrm_text = (
        "#!/bin/sh\n"
        "set -e\n"
        "if command -v update-desktop-database >/dev/null 2>&1; then\n"
        "  update-desktop-database /usr/share/applications >/dev/null 2>&1 || true\n"
        "fi\n"
        "exit 0\n"
    )

    ctrl_buf = io.BytesIO()
    seen_ctrl: set[str] = set()
    with tarfile.open(fileobj=ctrl_buf, mode="w:gz", format=tarfile.GNU_FORMAT, compresslevel=6) as tf_ctrl:
        add_bytes_to_tar(tf_ctrl, seen_ctrl, "./control", to_lf_bytes(control_text), 0o644)
        add_bytes_to_tar(tf_ctrl, seen_ctrl, "./md5sums", to_lf_bytes("\n".join(md5_lines) + "\n"), 0o644)
        add_bytes_to_tar(tf_ctrl, seen_ctrl, "./postinst", to_lf_bytes(postinst_text), 0o755)
        add_bytes_to_tar(tf_ctrl, seen_ctrl, "./postrm", to_lf_bytes(postrm_text), 0o755)
    control_tar_gz = ctrl_buf.getvalue()

    # 3. Assemble standard deb(5) ar archive
    deb_bytes = (
        b"!<arch>\n"
        + ar_entry("debian-binary", b"2.0\n")
        + ar_entry("control.tar.gz", control_tar_gz)
        + ar_entry("data.tar.gz", data_tar_gz)
    )
    out_path.write_bytes(deb_bytes)
    verify_linux_deb(out_path, deb_arch)
    print(f"[linux-{arch}] Built & verified .deb: {out_path.name} ({out_path.stat().st_size/1048576:.2f} MB)")
    return out_path


def verify_linux_deb(deb_path: Path, expected_deb_arch: str):
    raw = deb_path.read_bytes()
    if not raw.startswith(b"!<arch>\n"):
        raise RuntimeError(f"Invalid ar magic in {deb_path.name}")
    pos = 8
    members: dict[str, bytes] = {}
    while pos < len(raw):
        hdr = raw[pos : pos + 60]
        if len(hdr) != 60 or hdr[58:60] != b"`\n":
            raise RuntimeError(f"Corrupt ar header at offset {pos} in {deb_path.name}")
        name = hdr[:16].decode("ascii").strip()
        size = int(hdr[48:58].decode("ascii").strip())
        pos += 60
        data = raw[pos : pos + size]
        if len(data) != size:
            raise RuntimeError(f"Truncated ar member {name} in {deb_path.name}")
        members[name] = data
        pos += size + (size % 2)

    if list(members.keys()) != ["debian-binary", "control.tar.gz", "data.tar.gz"]:
        raise RuntimeError(f"Unexpected deb member order: {list(members.keys())}")
    if members["debian-binary"] != b"2.0\n":
        raise RuntimeError("debian-binary must be 2.0\\n")

    with tarfile.open(fileobj=io.BytesIO(members["control.tar.gz"]), mode="r:gz") as tf:
        ctrl = tf.extractfile("./control").read().decode("utf-8")
        if f"Architecture: {expected_deb_arch}" not in ctrl:
            raise RuntimeError(f"Architecture mismatch in control: expected {expected_deb_arch}")
        if "\r" in ctrl:
            raise RuntimeError("CRLF found in DEBIAN/control")
        postinst = tf.getmember("./postinst")
        if (postinst.mode & 0o111) == 0:
            raise RuntimeError("postinst is not executable")

    with tarfile.open(fileobj=io.BytesIO(members["data.tar.gz"]), mode="r:gz") as tf:
        names = {m.name: m for m in tf.getmembers()}
        for req_exec in ("./opt/mita-detector/runtime/node", "./opt/mita-detector/bin/mita-detector"):
            if req_exec not in names or (names[req_exec].mode & 0o111) == 0:
                raise RuntimeError(f"Missing executable {req_exec} in .deb data.tar.gz")
        sym = names.get("./usr/local/bin/mita-detector")
        if not sym or not sym.issym() or sym.linkname != "/opt/mita-detector/bin/mita-detector":
            raise RuntimeError("Missing or invalid symlink /usr/local/bin/mita-detector in .deb")


def update_release_manifests(version: str, repo: str, out_dir: Path):
    base_url = f"https://github.com/{repo}/releases/download/v{version}"
    asset_order = [
        f"Mita-Detector-Setup-v{version}.exe",
        f"Mita-Detector-Portable-v{version}.zip",
        f"Mita-Detector-macOS-arm64-v{version}.tar.gz",
        f"Mita-Detector-macOS-x64-v{version}.tar.gz",
        f"Mita-Detector-Linux-x64-v{version}.deb",
        f"Mita-Detector-Linux-x64-v{version}.tar.gz",
        f"Mita-Detector-Linux-arm64-v{version}.deb",
        f"Mita-Detector-Linux-arm64-v{version}.tar.gz",
    ]

    sums_lines = []
    info = {}
    for fname in asset_order:
        p = out_dir / fname
        if p.exists():
            h = sha256_file(p)
            sz = p.stat().st_size
            sums_lines.append(f"{h}  {fname}")
            info[fname] = {"sha256": h, "size": sz, "url": f"{base_url}/{fname}"}

    (out_dir / "SHA256SUMS.txt").write_bytes(to_lf_bytes("\n".join(sums_lines) + "\n"))

    win_zip = info.get(f"Mita-Detector-Portable-v{version}.zip", {})
    win_exe = info.get(f"Mita-Detector-Setup-v{version}.exe", {})
    mac_arm = info.get(f"Mita-Detector-macOS-arm64-v{version}.tar.gz", {})
    mac_x64 = info.get(f"Mita-Detector-macOS-x64-v{version}.tar.gz", {})
    lin_x64_tar = info.get(f"Mita-Detector-Linux-x64-v{version}.tar.gz", {})
    lin_x64_deb = info.get(f"Mita-Detector-Linux-x64-v{version}.deb", {})
    lin_arm_tar = info.get(f"Mita-Detector-Linux-arm64-v{version}.tar.gz", {})
    lin_arm_deb = info.get(f"Mita-Detector-Linux-arm64-v{version}.deb", {})

    manifest = {
        "version": version,
        "releasedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "minVersion": "1.0.0",
        "mandatory": False,
        "requiresInstaller": False,
        "title": f"米塔检测 v{version}（全平台公开内测版）",
        "notes": [
            f"米塔检测 v{version} 正式补齐 Windows + macOS (Apple Silicon / Intel) + Linux (.deb & 便携包 x64 / arm64) 全平台支持",
            "顶部与默认欢迎公告内置官方模型对比站 https://compare.mitaaita.com/ 入口，支持一键「不再弹出」",
            "跨平台支持 Cursor / Cline / Codex / Antigravity / Claude Code / Gemini CLI 自动探测与统一 SQLite 建表",
            "内置跨平台剪贴板读取与 SHA-256 校验应用内自动更新"
        ],
        "downloadUrl": win_zip.get("url", ""),
        "installerUrl": win_exe.get("url", ""),
        "releasePageUrl": f"https://github.com/{repo}/releases/tag/v{version}",
        "sha256": win_zip.get("sha256", ""),
        "installerSha256": win_exe.get("sha256", ""),
        "sizeBytes": win_zip.get("size", 0),
        "installerSizeBytes": win_exe.get("size", 0),
        "platforms": {
            "win32-x64": {
                "downloadUrl": win_zip.get("url", ""),
                "sha256": win_zip.get("sha256", ""),
                "sizeBytes": win_zip.get("size", 0),
                "installerUrl": win_exe.get("url", ""),
                "installerSha256": win_exe.get("sha256", ""),
                "installerSizeBytes": win_exe.get("size", 0),
            },
            "darwin-arm64": {
                "downloadUrl": mac_arm.get("url", ""),
                "sha256": mac_arm.get("sha256", ""),
                "sizeBytes": mac_arm.get("size", 0),
                "installerUrl": mac_arm.get("url", ""),
            },
            "darwin-x64": {
                "downloadUrl": mac_x64.get("url", ""),
                "sha256": mac_x64.get("sha256", ""),
                "sizeBytes": mac_x64.get("size", 0),
                "installerUrl": mac_x64.get("url", ""),
            },
            "linux-x64": {
                "downloadUrl": lin_x64_tar.get("url", ""),
                "sha256": lin_x64_tar.get("sha256", ""),
                "sizeBytes": lin_x64_tar.get("size", 0),
                "installerUrl": lin_x64_deb.get("url", ""),
                "installerSha256": lin_x64_deb.get("sha256", ""),
                "installerSizeBytes": lin_x64_deb.get("size", 0),
            },
            "linux-arm64": {
                "downloadUrl": lin_arm_tar.get("url", ""),
                "sha256": lin_arm_tar.get("sha256", ""),
                "sizeBytes": lin_arm_tar.get("size", 0),
                "installerUrl": lin_arm_deb.get("url", ""),
                "installerSha256": lin_arm_deb.get("sha256", ""),
                "installerSizeBytes": lin_arm_deb.get("size", 0),
            },
        },
    }
    (out_dir / "latest.json").write_bytes(to_lf_bytes(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"))
    print(f"[manifest] Updated SHA256SUMS.txt ({len(sums_lines)} files) and multi-platform latest.json")


def main():
    ap = argparse.ArgumentParser(description="Build macOS & Linux release packages for 米塔检测")
    ap.add_argument("--version", default="1.2.0-beta.1")
    ap.add_argument("--node-version", default=DEFAULT_NODE_VERSION)
    ap.add_argument("--repo", default=DEFAULT_REPO)
    ap.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR))
    ap.add_argument("--cache-dir", default=str(DEFAULT_NODE_CACHE))
    ap.add_argument("--download-only", action="store_true", help="Only download & verify official Node.js binaries")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    cache_dir = Path(args.cache_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)

    shasums = fetch_node_shasums(args.node_version, cache_dir)
    node_bins = {}
    for plat, arch in (("darwin", "arm64"), ("darwin", "x64"), ("linux", "x64"), ("linux", "arm64")):
        node_bins[(plat, arch)] = get_official_node_binary(args.node_version, plat, arch, cache_dir, shasums)

    if args.download_only:
        print("[download-only] All 4 official Node.js binaries downloaded & verified!")
        return

    # Ensure icons exist
    icns_path = ROOT / "launcher" / "AppIcon.icns"
    png_path = ROOT / "launcher" / "app-icon.png"
    if not icns_path.exists() or not png_path.exists():
        raise RuntimeError("Missing launcher/AppIcon.icns or launcher/app-icon.png; run python launcher/make-icon.py first")
    icns_bytes = icns_path.read_bytes()
    png_bytes = png_path.read_bytes()

    app_files = collect_app_files()
    print(f"[app] Collected {len(app_files)} clean source/engine files")

    for arch in ("arm64", "x64"):
        build_macos_package(args.version, arch, node_bins[("darwin", arch)], app_files, icns_bytes, out_dir)

    for arch in ("x64", "arm64"):
        build_linux_tarball(args.version, arch, node_bins[("linux", arch)], app_files, png_bytes, out_dir)
        build_linux_deb(args.version, arch, node_bins[("linux", arch)], app_files, png_bytes, out_dir)

    update_release_manifests(args.version, args.repo, out_dir)
    print("\n[ALL DONE] All macOS & Linux packages built and verified successfully!")


if __name__ == "__main__":
    main()

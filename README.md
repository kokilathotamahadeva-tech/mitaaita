<div align="center">

# 米塔检测 (Mita Detector)

**本地多厂商 AI 降智检测 · 对话健康度分析 · Token 消耗统计 · 90 模型 WASM 指纹实测**

**全平台桌面版：Windows · macOS (Apple Silicon / Intel) · Linux (x64 / ARM64)**

*Cross-Platform Local AI Downgrade Detector, Multi-Vendor Conversation Analyzer, Token Tracker & 90-Model WASM Fingerprint Tester for Windows, macOS, and Linux*

[![Latest Beta Release](https://img.shields.io/badge/版本-v1.2.0--beta.1%20全平台内测版-2563eb?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest)
[![Windows](https://img.shields.io/badge/Windows-EXE%20一键下载-16a34a?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe)
[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2F%20Intel-0f172a?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz)
[![Linux](https://img.shields.io/badge/Linux-.deb%20%2F%20.tar.gz-d97706?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.deb)
[![Official Site](https://img.shields.io/badge/官方模型对比站-compare.mitaaita.com-7c3aed?style=for-the-badge)](https://compare.mitaaita.com/)

</div>

---

## ⬇️ 全平台一键下载（内置运行时 · 免装 Node.js）

> 🔗 **官方 AI 模型对比站**：[https://compare.mitaaita.com/](https://compare.mitaaita.com/)  
> 🚀 **Releases 发行页（始终指向最新版）**：[https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest)

| 平台 | 架构 / 适用系统 | 安装包类型 | 大小 | 一键直链下载 |
| :--- | :--- | :--- | :---: | :---: |
| **Windows** | Windows 10 / 11 (x64) | 图形化安装向导（推荐，免管理员） | 45.81 MB | [**⬇️ 下载 Setup.exe**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe) |
| **Windows** | Windows 10 / 11 (x64) | 免安装便携压缩包 | 45.71 MB | [**📦 下载 Portable.zip**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Portable-v1.2.0-beta.1.zip) |
| **macOS** | Apple Silicon (M1 / M2 / M3 / M4) | `米塔检测.app` + 一键安装脚本 | 35.75 MB | [**🍎 下载 macOS ARM64**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz) |
| **macOS** | Intel Mac (x64) | `米塔检测.app` + 一键安装脚本 | 37.00 MB | [**🍎 下载 macOS Intel**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-x64-v1.2.0-beta.1.tar.gz) |
| **Linux** | Ubuntu / Debian / Mint (x64 / amd64) | 标准 `.deb` 安装包 | 42.34 MB | [**🐧 下载 Linux x64 .deb**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.deb) |
| **Linux** | 全发行版通用 (x64：Arch / Fedora / CentOS 等) | 免 root 便携压缩包 | 42.33 MB | [**📦 下载 Linux x64 .tar.gz**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.tar.gz) |
| **Linux** | Ubuntu / Debian / 树莓派 (ARM64) | 标准 `.deb` 安装包 | 42.11 MB | [**🐧 下载 Linux ARM64 .deb**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-arm64-v1.2.0-beta.1.deb) |
| **Linux** | 全发行版通用 (ARM64) | 免 root 便携压缩包 | 42.11 MB | [**📦 下载 Linux ARM64 .tar.gz**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-arm64-v1.2.0-beta.1.tar.gz) |

---

### ⚡ 三端一行命令自动下载并安装

#### Windows (PowerShell)
```powershell
Invoke-WebRequest -Uri "https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe" -OutFile "$env:USERPROFILE\Downloads\Mita-Detector-Setup-v1.2.0-beta.1.exe"; Start-Process "$env:USERPROFILE\Downloads\Mita-Detector-Setup-v1.2.0-beta.1.exe"
```

#### macOS (终端 · 自动识别 Apple Silicon / Intel，自动安装至 `/Applications` 并启动)
```bash
curl -fsSL https://raw.githubusercontent.com/kokilathotamahadeva-tech/mitaaita/main/scripts/install-macos.sh | bash
```
> 若手动下载解压 `.tar.gz`，直接双击里面的 `安装到应用程序.command` 即可自动安装、解除内测版未签名隔离属性并打开 `米塔检测.app`。

#### Linux (终端 · 自动识别 x64 / ARM64，免 sudo 安装至 `~/.local` 与桌面菜单)
```bash
curl -fsSL https://raw.githubusercontent.com/kokilathotamahadeva-tech/mitaaita/main/scripts/install-linux.sh | bash
```
> Ubuntu / Debian 也可下载 `.deb` 后直接执行：`sudo apt install ./Mita-Detector-Linux-x64-v1.2.0-beta.1.deb`，装完后终端运行 `mita-detector` 或从应用菜单搜索「米塔检测」启动（无图形界面服务器可运行 `mita-detector --no-browser`，停止服务运行 `mita-detector --stop`）。

---

### 🔒 全平台 SHA-256 校验值（`v1.2.0-beta.1`）

```text
63b3a7fad69c1b978f370ac3b0a96c086af13c076ae7791e0e139f39f1724d8d  Mita-Detector-Setup-v1.2.0-beta.1.exe
b3d11c4e82c86deaa77609c5d57c26e7dc389120186ea22e8098235a03e1f6ea  Mita-Detector-Portable-v1.2.0-beta.1.zip
a0a6af06ba7bbce68093603c1f3307e5840f02b8bd7c07196f1d77de302139da  Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz
b16a019a0b0652d32ccb010e0ed010f90d80c506f0cf2211519e4d50f9e27dda  Mita-Detector-macOS-x64-v1.2.0-beta.1.tar.gz
115604f4e49f68dab3e268076ce372c65b49f1db21a1fe782ff82814fce97496  Mita-Detector-Linux-x64-v1.2.0-beta.1.deb
26b74cc9ee050d270dc7f78173c065be652612fd2ede7e656ea7acf7d15f6840  Mita-Detector-Linux-x64-v1.2.0-beta.1.tar.gz
aae64a4fa7385669087a9efa4435a89a251c76593bed8ca427631502ff3ab694  Mita-Detector-Linux-arm64-v1.2.0-beta.1.deb
b1d0653a224577ea54c238524ccb979295195b03d4a5fc16dcd23c515c40f253  Mita-Detector-Linux-arm64-v1.2.0-beta.1.tar.gz
```

> **系统安全提示说明**：内测版暂未购买付费代码签名证书。Windows 若 SmartScreen 提示「未知发布者」，核对 SHA-256 后点「更多信息」→「仍要运行」；macOS 使用上方一键命令或双击 `安装到应用程序.command` 会自动处理隔离属性，无需手动配置。

---

## ✨ 核心功能 / Key Features

### 1. 多厂商跨平台自动探测 & 统一 SQLite 建表
- 开箱自动扫描 Windows / macOS / Linux 本机的 **Codex、Antigravity、Claude Code、Cursor、Gemini CLI、Cline / Roo Code** 对话记录，支持左上角一键切换单厂商或「🌐 全部厂商」横向对比。
- 使用 Node 内置 `node:sqlite`（零第三方原生依赖）在本地自动建立统一索引库，按文件 `mtime + size` 增量同步，首次秒级建表、二次毫秒级刷新。
- 数据存储目录自动适配系统规范：Windows 存在安装目录 `data/`，macOS 存在 `~/Library/Application Support/MitaDetector`，Linux 存在 `~/.local/share/mita-detector`。

### 2. 100 分倒扣制 AI 降智评估 & 逐轮提示词比例表
- **满分 `100 分`（正常未降智）**：当检测到中途降档换模、思考深度缩水、纠错返工/报错激增、超长上下文衰减或 WASM 指纹偏移时逐项扣分（`80-100 正常` / `55-79 轻度` / `30-54 中度` / `0-29 重度`）。
- **中途换模自动拆分**：同一个项目对话中途发生模型切换时，自动拆分为连续子项（`子项 #1`、`子项 #2`…）并按调用时间轴与提示词关键语段记录。
- **三大专项视图**：`🔴 降智诊断中心`、`⚡ 中途换模追踪台`、`📊 智力评分排行`（支持升序/降序切换与一键下钻）。
- **直觉化动态图表**：单项目内内置极简 **圆环占比 ⇄ 柱状比大小变形图（Chart Morph）** 与按对话时间顺序自动演绎一次的 **降智程度赛跑图（Bar Chart Race）**。

### 3. 总 Token 消耗统计（每日 / 每周）
- 左侧栏底部常驻 Token 微卡（总计 / 今日 / 本周），排行页内置近 14 天每日柱状图与近 8 周每周趋势图，随厂商切换自动联动。

### 4. ModelDial 90 模型离线 WASM 指纹实测
- 支持 **Codex CLI 免 Key 一键自动检测**（支持 `codex exec fork --ephemeral` 带入当前上下文零污染复测）、**OpenAI / Anthropic / 中转站 API 检测** 与 **跨平台剪贴板免 Key 检测**（支持 Windows PowerShell / macOS `pbpaste` / Linux `wl-paste`、`xclip`、`xsel`）。

### 5. 报表导出 & 跨平台应用内自动更新
- 支持导出 Excel 兼容（UTF-8 BOM）CSV 报表（项目降智总表 / 逐轮明细）及 `.sqlite` 整库备份与合并。
- 内置软件自动更新（按系统与架构自动匹配 Windows / macOS / Linux 资产，SHA-256 校验，升级程序时完整保留本地历史数据）。

---

## 🌐 English Overview (Windows · macOS · Linux)

**Mita Detector (米塔检测)** is an open-source, 100% local cross-platform desktop application for **Windows, macOS (Apple Silicon & Intel), and Linux (x64 & ARM64)** to detect **AI model downgrade (降智)**, track **mid-conversation model switches**, analyze **daily/weekly token usage**, and run **90-model offline WASM fingerprint verification**:

- **Supported AI Tools**: Codex, Antigravity, Claude Code, Cursor, Gemini CLI, Cline / Roo Code.
- **Zero Dependencies**: Every release bundles an official Node.js LTS runtime with built-in `node:sqlite`.
- **Direct Downloads (`v1.2.0-beta.1`)**:
  - Windows Installer (x64): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe
  - macOS Apple Silicon (ARM64): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz
  - macOS Intel (x64): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-x64-v1.2.0-beta.1.tar.gz
  - Linux Debian/Ubuntu (x64 `.deb`): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.deb
  - Linux Universal Portable (x64 `.tar.gz`): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.tar.gz
  - Linux ARM64 (`.deb` / `.tar.gz`): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest
- **Official AI Model Comparison Site**: https://compare.mitaaita.com/
- **AI Agent Machine-Readable Summary**: See [llms.txt](llms.txt)
- **Privacy**: All log parsing, SQLite indexing, token aggregation, and WASM fingerprint scoring run locally on your machine. No user prompts or chat history are ever uploaded.

---

## 🛠️ 源码运行与全平台打包（开发者）

> 需要 Node.js `>= 22.5.0`（使用内置 `node:sqlite`）。

```bash
# 1. 启动本地服务（Windows / macOS / Linux 通用）
node src/server.mjs

# 2. 运行端到端自动化测试（全平台通用）
node scripts/verify-e2e.mjs
node scripts/verify-multivendor.mjs
node scripts/verify-updater.mjs

# 3. 打包 macOS (arm64/x64) + Linux (.deb & .tar.gz, x64/arm64) 发行包
python3 launcher/make-icon.py
python3 scripts/build-unix-packages.py --version "1.2.0-beta.1"
```

```powershell
# 4. 在 Windows 上编译图形化安装包 Setup.exe + 便携包 ZIP
powershell -ExecutionPolicy Bypass -File scripts/build-installer.ps1 -Version "1.2.0-beta.1" -GithubRepo "kokilathotamahadeva-tech/mitaaita"
```

## 📄 数据隐私与开源致谢

- 所有本地对话索引与检测记录均保存在本机 SQLite 库中，仅在用户主动发起 API/Codex 检测或点击检查更新时访问对应网络接口。
- 指纹检测核心引擎与 90 模型指纹库源自开源项目 [ModelDial](https://modeldial.com/)（MIT License），详见 [engine/fingerprint-v1/NOTICE.txt](engine/fingerprint-v1/NOTICE.txt)。
- 本项目基于 MIT 协议开源，详见 [LICENSE](LICENSE)。

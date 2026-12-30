<div align="center">

# 米塔检测 (Mita Detector)

**本地多厂商 AI 降智检测 · 对话健康度分析 · Token 消耗统计 · 90 模型离线 WASM 指纹实测**

**全平台桌面版：Windows · macOS (Apple Silicon / Intel) · Linux (x64 / ARM64)**

*Cross-Platform Local AI Downgrade Detector, Multi-Vendor Conversation Analyzer, Token Tracker & 90-Model Offline WASM Fingerprint Tester for Windows, macOS, and Linux*

[![Latest Beta Release](https://img.shields.io/badge/版本-v1.2.0--beta.1%20全平台内测版-2563eb?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest)
[![Windows](https://img.shields.io/badge/Windows-Inno%20Setup%20安装包%20(35.7MB)-16a34a?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe)
[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2F%20Intel-0f172a?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz)
[![Linux](https://img.shields.io/badge/Linux-.deb%20%2F%20.tar.gz-d97706?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.deb)
[![Official Site](https://img.shields.io/badge/官方模型对比站-compare.mitaaita.com-7c3aed?style=for-the-badge)](https://compare.mitaaita.com/)

</div>

---

## ⬇️ 全平台一键下载（内置运行时 · 免装 Node.js · 零攻击性纯净构建）

> 🔗 **官方 AI 模型对比站**：[https://compare.mitaaita.com/](https://compare.mitaaita.com/)  
> 🚀 **Releases 发行页（始终指向最新版）**：[https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest)

| 平台 | 架构 / 适用系统 | 安装包类型 | 大小 | 一键直链下载 |
| :--- | :--- | :--- | :---: | :---: |
| **Windows** | Windows 10 / 11 (x64) | 标准 Inno Setup 简体中文安装包（推荐，免管理员） | 35.72 MB | [**⬇️ 下载 Setup.exe**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe) |
| **Windows** | Windows 10 / 11 (x64) | 免安装便携压缩包 | 45.71 MB | [**📦 下载 Portable.zip**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Portable-v1.2.0-beta.1.zip) |
| **macOS** | Apple Silicon (M1 / M2 / M3 / M4) | `米塔检测.app` + 一键安装脚本 | 35.73 MB | [**🍎 下载 macOS ARM64**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz) |
| **macOS** | Intel Mac (x64) | `米塔检测.app` + 一键安装脚本 | 36.98 MB | [**🍎 下载 macOS Intel**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-x64-v1.2.0-beta.1.tar.gz) |
| **Linux** | Ubuntu / Debian / Mint (x64 / amd64) | 标准 `.deb` 安装包 | 42.31 MB | [**🐧 下载 Linux x64 .deb**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.deb) |
| **Linux** | 全发行版通用 (x64：Arch / Fedora / CentOS 等) | 免 root 便携压缩包 | 42.31 MB | [**📦 下载 Linux x64 .tar.gz**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.tar.gz) |
| **Linux** | Ubuntu / Debian / 树莓派 (ARM64) | 标准 `.deb` 安装包 | 42.09 MB | [**🐧 下载 Linux ARM64 .deb**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-arm64-v1.2.0-beta.1.deb) |
| **Linux** | 全发行版通用 (ARM64) | 免 root 便携压缩包 | 42.09 MB | [**📦 下载 Linux ARM64 .tar.gz**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-arm64-v1.2.0-beta.1.tar.gz) |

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
> 若手动下载解压 `.tar.gz`，直接双击里面的 `安装到应用程序.command` 即可自动安装并打开 `米塔检测.app`。

#### Linux (终端 · 自动识别 x64 / ARM64，免 sudo 安装至 `~/.local` 与桌面菜单)
```bash
curl -fsSL https://raw.githubusercontent.com/kokilathotamahadeva-tech/mitaaita/main/scripts/install-linux.sh | bash
```
> Ubuntu / Debian 也可下载 `.deb` 后执行 `sudo apt install ./Mita-Detector-Linux-x64-v1.2.0-beta.1.deb`，装完后运行 `mita-detector` 或从应用菜单点「米塔检测」启动（无图形环境支持 `mita-detector --no-browser`，停止服务运行 `mita-detector --stop`）。

---

### 🔒 全平台 SHA-256 校验值（`v1.2.0-beta.1`）

```text
8ad49a2c6c88e12b2a3d85e5fdcf686c77bd53d9c5dbd477770b52095fc9ce76  Mita-Detector-Setup-v1.2.0-beta.1.exe
5effec939ca18c3c3f08ab41a708de0eba0de726b9b363e20cd58cf9227b1a08  Mita-Detector-Portable-v1.2.0-beta.1.zip
1e6b80a449ad0008d6feb576de2b28f00801808ffa0b37ec9bfd9d7450dc34b3  Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz
8d2d54a50d4da24ffcde22542cd288f568866f1d711ac6cc1b7ebdfea3219c04  Mita-Detector-macOS-x64-v1.2.0-beta.1.tar.gz
fd54be37ea4545d86a3c32a5a987ffa1a6ac02218ec89142940792f5a59030f1  Mita-Detector-Linux-x64-v1.2.0-beta.1.deb
8dcfe449ea655a8e28dd7b09c38dca4d0adf0fa799bf5c890cb22a7b1ee00b5  Mita-Detector-Linux-x64-v1.2.0-beta.1.tar.gz
46e5e2d4ca446fe507e706644c7547300dc20f6dfba901ae851462dc4074eeda  Mita-Detector-Linux-arm64-v1.2.0-beta.1.deb
4ea99073f0d03d7596e06e2101ff51f107a98c9386e73e5d0997eb74eca2541e  Mita-Detector-Linux-arm64-v1.2.0-beta.1.tar.gz
```

---

## ✨ 核心功能 / Key Features

### 1. 多厂商跨平台自动探测 & 统一 SQLite 建表
- 开箱自动扫描 Windows / macOS / Linux 本机的 **Codex、Antigravity、Claude Code、Cursor、Gemini CLI、Cline / Roo Code** 对话记录，支持左上角一键切换单厂商或「🌐 全部厂商」横向对比。
- 使用 Node 内置 `node:sqlite`（零第三方原生依赖）在本地自动建立统一索引库，按文件 `mtime + size` 增量同步，首次秒级建表、二次毫秒级刷新。
- **两段式实时启动引导**：首次在新电脑打开立即展示原生引导窗与前端三阶段 6 厂商实时扫描进度条，防重复点击。

### 2. 100 分倒扣制 AI 降智评估 & 逐轮提示词比例表
- **满分 `100 分`（正常未降智）**：当检测到中途降档换模、思考深度缩水、纠错返工/报错激增、超长上下文衰减或 WASM 指纹偏移时逐项扣分（`80-100 正常` / `55-79 轻度` / `30-54 中度` / `0-29 重度`）。
- **中途换模自动拆分**：同一个项目对话中途发生模型切换时，自动拆分为连续子项并按调用时间轴与提示词关键语段记录。
- **动态图表**：单项目内内置极简 **圆环占比 ⇄ 柱状比大小变形图（Chart Morph）** 与按对话时间顺序自动演绎一次的 **降智程度赛跑图（Bar Chart Race）**。

### 3. 总 Token 消耗统计（每日 / 每周）& 90 模型离线 WASM 指纹实测
- 左侧栏底部常驻 Token 微卡（总计 / 今日 / 本周），排行页内置近 14 天每日与近 8 周每周趋势图，随厂商切换联动。
- 内置 ModelDial 90 模型离线 WASM 指纹引擎，支持 Codex CLI 上下文 Fork 实测、API 实测与网页剪贴板免 Key 实测。

### 4. 纯净零攻击性设计与唯一远程公告接口
- **高兼容性零误报**：采用标准 Inno Setup 打包与 `asInvoker` 清单，彻底移除应用内自更新下载覆写、模型库远程覆写、`powershell.exe` / `cmd.exe` 子进程拉起与暴力杀进程行为，所有程序文件静态只读。
- **唯一远程运营接口（[announcement.json](announcement.json)）**：仅保留只读 JSON 公告拉取（支持 GitHub Raw 与 jsDelivr 国内镜像自动容灾及本地缓存回退），严格过滤非 `https://` 链接；每次启动展示最新公告排版与 `https://compare.mitaaita.com/` 入口。

---

## 🌐 English Overview (Windows · macOS · Linux)

**Mita Detector (米塔检测)** is an open-source, 100% local cross-platform desktop application for **Windows, macOS (Apple Silicon & Intel), and Linux (x64 & ARM64)** to detect **AI model downgrade (降智)**, track **mid-conversation model switches**, analyze **daily/weekly token usage**, and run **90-model offline WASM fingerprint verification**:

- **Supported AI Tools**: Codex, Antigravity, Claude Code, Cursor, Gemini CLI, Cline / Roo Code.
- **Zero Dependencies & Clean Security Posture**: Standard Inno Setup installer (Windows) + official Node.js LTS runtimes; no self-modifying auto-updater, no hidden shell invocations, 100% local SQLite analysis.
- **Direct Downloads (`v1.2.0-beta.1`)**:
  - Windows Installer (Inno Setup, 35.72 MB): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe
  - macOS Apple Silicon (ARM64, 35.73 MB): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-arm64-v1.2.0-beta.1.tar.gz
  - macOS Intel (x64, 36.98 MB): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-macOS-x64-v1.2.0-beta.1.tar.gz
  - Linux Debian/Ubuntu (x64 `.deb`, 42.31 MB): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.deb
  - Linux Universal Portable (x64 `.tar.gz`, 42.31 MB): https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Linux-x64-v1.2.0-beta.1.tar.gz
- **Official AI Model Comparison Site**: https://compare.mitaaita.com/
- **AI Agent Machine-Readable Summary**: See [llms.txt](llms.txt)

---

## 🛠️ 源码运行与全平台打包（开发者）

```bash
# 1. 本地启动服务（需要 Node.js >= 22.5.0）
node src/server.mjs

# 2. 运行全部自动化与零攻击性静态审计测试
node scripts/verify-av-hygiene.mjs
node scripts/verify-announcement.mjs
node scripts/verify-e2e.mjs
node scripts/verify-multivendor.mjs

# 3. 打包 macOS + Linux 发行包
python3 launcher/make-icon.py
python3 scripts/build-unix-packages.py --version "1.2.0-beta.1"
```

```powershell
# 4. 在 Windows 上通过 Inno Setup 编译标准安装包 + 便携包 ZIP
powershell -ExecutionPolicy Bypass -File scripts/build-installer.ps1 -Version "1.2.0-beta.1"
```

## 📄 数据隐私与开源致谢

- 所有本地对话索引与检测记录均保存在本机 SQLite 库中，绝不上传任何用户聊天内容。
- 指纹检测核心引擎与 90 模型指纹库源自开源项目 [ModelDial](https://modeldial.com/)（MIT License），详见 [engine/fingerprint-v1/NOTICE.txt](engine/fingerprint-v1/NOTICE.txt)。
- 本项目基于 MIT 协议开源，详见 [LICENSE](LICENSE)。

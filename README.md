<div align="center">

# 米塔检测 (Mita Detector)

**本地多厂商 AI 降智检测 · 对话健康度分析 · Token 消耗统计 · 90 模型 WASM 指纹实测（Windows 桌面版）**

*Local AI Downgrade Detector, Multi-Vendor Conversation Analyzer, Token Usage Tracker & 90-Model WASM Fingerprint Tester for Windows*

[![Latest Beta Release](https://img.shields.io/badge/版本-v1.2.0--beta.1%20公开内测版-2563eb?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest)
[![One-Click Download](https://img.shields.io/badge/一键下载-Windows%20安装包%20(45.8MB)-16a34a?style=for-the-badge)](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe)
[![Official Site](https://img.shields.io/badge/官方模型对比站-compare.mitaaita.com-f59e0b?style=for-the-badge)](https://compare.mitaaita.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=for-the-badge)](LICENSE)

</div>

---

## ⬇️ 一键下载（Windows 10 / 11 x64 · 免装环境）

> 🔗 **官方 AI 模型对比站**：[https://compare.mitaaita.com/](https://compare.mitaaita.com/)

| 下载方式 | 文件名 | 大小 | 说明 | 一键直链 |
| :--- | :--- | :---: | :--- | :---: |
| **标准安装版（推荐）** | `Mita-Detector-Setup-v1.2.0-beta.1.exe` | 45.80 MB | 双击图形化安装向导，内置便携运行时，免管理员权限，自动建桌面/开始菜单快捷方式与卸载项 | [**⬇️ 立即一键下载 EXE**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe) |
| **零依赖便携版** | `Mita-Detector-Portable-v1.2.0-beta.1.zip` | 45.71 MB | 解压后双击 `米塔检测.exe` 即用，无需本机安装 Node.js | [**📦 立即一键下载 ZIP**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Portable-v1.2.0-beta.1.zip) |
| **全部版本与校验文件** | GitHub Releases | — | 查看更新日志、`latest.json` 与 `SHA256SUMS.txt` | [**🚀 前往 Releases 页面**](https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest) |

### ⚡ PowerShell 一行命令自动下载并启动安装向导

```powershell
Invoke-WebRequest -Uri "https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe" -OutFile "$env:USERPROFILE\Downloads\Mita-Detector-Setup-v1.2.0-beta.1.exe"; Start-Process "$env:USERPROFILE\Downloads\Mita-Detector-Setup-v1.2.0-beta.1.exe"
```

### 🔒 SHA-256 校验值（`v1.2.0-beta.1`）

- `Mita-Detector-Setup-v1.2.0-beta.1.exe`: `20153385c4e335f518018a3d86d3a1af7b11cbb79f9edb33e2e3567fd33005ee`
- `Mita-Detector-Portable-v1.2.0-beta.1.zip`: `b607fc6d695fafe24e215759ea3f38a9a10fd7887fc1ed3042533409d604835b`

> **Windows SmartScreen 提示说明**：内测版暂未购买付费 EV 代码签名证书，首次双击安装包若 Windows 提示「未知发布者」，可先核对上方 SHA-256，再点击 **「更多信息」→「仍要运行」** 即可。

---

## ✨ 核心功能 / Key Features

### 1. 多厂商零配置自动探测 & 统一 SQLite 建表
- 开箱自动扫描本机 **Codex、Antigravity、Claude Code、Cursor、Gemini CLI、Cline / Roo Code** 对话记录，支持左上角一键切换单厂商或「🌐 全部厂商」横向对比。
- 使用 Node 内置 `node:sqlite`（零第三方原生依赖）在本地自动建立统一索引库 `data/modeldial-cache.sqlite`，按文件 `mtime + size` 增量同步，首次秒级建表、二次毫秒级刷新。

### 2. 100 分倒扣制 AI 降智评估 & 逐轮提示词比例表
- **满分 `100 分`（正常未降智）**：当检测到中途降档换模、思考深度缩水、纠错返工/报错激增、超长上下文衰减或 WASM 指纹偏移时逐项扣分（`80-100 正常` / `55-79 轻度` / `30-54 中度` / `0-29 重度`）。
- **中途换模自动拆分**：同一个项目对话中途发生模型切换时，自动拆分为连续子项（`子项 #1`、`子项 #2`…）并按调用时间轴与提示词关键语段记录。
- **三大专项视图**：`🔴 降智诊断中心`、`⚡ 中途换模追踪台`、`📊 智力评分排行`（支持升序/降序切换与一键下钻）。
- **直觉化动态图表**：单项目内内置极简 **圆环占比 ⇄ 柱状比大小变形图（Chart Morph）** 与按对话时间顺序自动演绎一次的 **降智程度赛跑图（Bar Chart Race）**。

### 3. 总 Token 消耗统计（每日 / 每周）
- 左侧栏底部常驻 Token 微卡（总计 / 今日 / 本周），排行页内置近 14 天每日柱状图与近 8 周每周趋势图，随厂商切换自动联动。

### 4. ModelDial 90 模型离线 WASM 指纹实测
- 支持 **Codex CLI 免 Key 一键自动检测**（支持 `codex exec fork --ephemeral` 带入当前上下文零污染复测）、**OpenAI / Anthropic / 中转站 API 检测** 与 **网页 / IDE 剪贴板免 Key 检测**。

### 5. 报表导出 & 应用内一键热更新
- 支持导出 Excel 兼容（UTF-8 BOM）CSV 报表（项目降智总表 / 逐轮明细）及 `.sqlite` 整库备份与合并。
- 内置软件自动更新（支持 `beta` / `stable` 通道、SHA-256 校验与一键热更新），升级程序时完整保留本地 `data/` 历史数据。

---

## 🌐 English Overview (For Global Users & AI Assistants)

**Mita Detector (米塔检测)** is an open-source, 100% local Windows desktop application for detecting **AI model downgrade (降智)**, tracking **mid-conversation model switches**, analyzing **daily/weekly token consumption**, and running **90-model offline WASM fingerprint verification** across popular AI coding assistants:

- **Supported AI Tools**: Codex, Antigravity, Claude Code, Cursor, Gemini CLI, Cline / Roo Code.
- **Direct Windows Installer Download (`v1.2.0-beta.1`)**: https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Setup-v1.2.0-beta.1.exe
- **Direct Portable ZIP Download (`v1.2.0-beta.1`)**: https://github.com/kokilathotamahadeva-tech/mitaaita/releases/download/v1.2.0-beta.1/Mita-Detector-Portable-v1.2.0-beta.1.zip
- **Official AI Model Comparison Site**: https://compare.mitaaita.com/
- **AI Agent Machine-Readable Summary**: See [llms.txt](llms.txt)
- **Privacy**: All chat log parsing, SQLite indexing, token aggregation, and WASM fingerprint scoring run locally on your machine. No user prompts or conversation history are ever uploaded.

---

## 🛠️ 源码运行与打包（开发者）

> 环境要求：Node.js `>= 22.5.0`（使用内置 `node:sqlite`）及 Windows .NET Framework 4.x（自带 `csc.exe`）。

```powershell
# 1. 本地启动服务
node src/server.mjs

# 2. 运行端到端自动化测试
node scripts/verify-e2e.mjs
node scripts/verify-multivendor.mjs
node scripts/verify-updater.mjs

# 3. 一键编译图形化安装包 Setup.exe + 便携包 ZIP + latest.json + SHA256SUMS.txt
powershell -ExecutionPolicy Bypass -File scripts/build-installer.ps1 -Version "1.2.0-beta.1" -GithubRepo "kokilathotamahadeva-tech/mitaaita"
```

## 📄 数据隐私与开源致谢

- 所有本地对话索引与检测记录均保存在程序目录 `data/modeldial-cache.sqlite` 中，仅在用户主动发起 API/Codex 检测或点击检查更新时访问对应网络接口。
- 指纹检测核心引擎与 90 模型指纹库源自开源项目 [ModelDial](https://modeldial.com/)（MIT License），详见 [engine/fingerprint-v1/NOTICE.txt](engine/fingerprint-v1/NOTICE.txt)。
- 本项目基于 MIT 协议开源，详见 [LICENSE](LICENSE)。

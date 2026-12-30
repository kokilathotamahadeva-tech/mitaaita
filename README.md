# 米塔检测 (Mita Detector · 内测版)

> 🔗 **官方模型对比站**：[https://compare.mitaaita.com/](https://compare.mitaaita.com/)

本地化的 **AI 对话降智诊断、多厂商对话分析、Token 消耗统计与 ModelDial 90 模型 WASM 指纹实测** Windows 桌面应用。所有本地聊天记录扫描、SQLite 建表、Token 统计与指纹推理均在本机离线完成，**绝不上传任何用户对话内容**。

## 核心功能

- **多厂商零配置自动探测与统一建表（Node 内置 `node:sqlite`，零第三方依赖）**
  - 开箱自动探测本机 **Codex、Antigravity、Claude Code、Cursor、Gemini CLI、Cline / Roo Code** 对话记录，支持左上角一键切换单厂商或「🌐 全部厂商」横向对比。
  - 单趟并发增量同步（按文件 `mtime + size` 跳过未变动对话），首次建表秒级完成，二次刷新毫秒级响应。
- **100 分倒扣制降智评估 & 逐轮提问比例表**
  - 满分 `100 分`（正常未降智），检测到中途降档换模、思考深度缩水、纠错返工/报错、超长上下文负载或 WASM 指纹偏移时逐项扣分，每轮提问展示提示词关键语段、模型与扣分依据。
  - 中途换模项目自动拆分为连续子项（`子项 #1`、`子项 #2`…），附带「🔴 降智诊断中心」「⚡ 中途换模追踪台」「📊 智力评分排行」。
  - 单项目内内置极简 **圆环 ⇄ 柱状变形图** 与按对话时间顺序自动演绎一次的 **降智程度赛跑图**。
- **总 Token 消耗统计（今日 / 本周 / 每日近 14 天 / 每周近 8 周）**
  - 左侧栏底部常驻微卡 + 排行页交互趋势柱状图，随厂商切换自动联动。
- **ModelDial 官方 90 模型离线 WASM 指纹实测**
  - 支持 Codex CLI 免 Key 一键自动检测（含 `codex exec fork --ephemeral` 带入上下文零污染实测）、OpenAI/Anthropic/中转站 API 自动检测、网页/IDE 剪贴板免 Key 检测。
- **报表导出与应用内自动更新**
  - 支持导出 Excel 兼容 UTF-8 BOM 报表（项目降智总表 / 逐轮提问明细 CSV）与整库 `.sqlite` 备份/合并。
  - 内置远程版本检查（支持自定义 `latest.json` 与 GitHub Releases）与 SHA-256 校验一键热更新（更新程序时完整保留本地 `data/` 数据）。

## 安装方式（Windows 10 / 11 x64）

前往本仓库 **Releases** 页面下载：

1. **标准安装版（推荐）**：`Mita-Detector-Setup-vX.Y.Z.exe`
   - 双击图形化安装向导即可完成安装（默认安装至 `%LOCALAPPDATA%\Programs\米塔检测`，无需管理员权限，自动创建桌面/开始菜单快捷方式并注册到系统「应用和功能」卸载列表）。
   - *注：因未购买付费 EV 代码签名证书，首次运行若 Windows SmartScreen 弹出「未知发布者」，请核对 Release 页提供的 SHA-256 后点击「更多信息」→「仍要运行」。*
2. **零依赖便携版**：`Mita-Detector-Portable-vX.Y.Z.zip`
   - 解压后直接双击 `米塔检测.exe` 即用（已内置精简 Node 运行时，无需目标电脑安装 Node.js）。

## 源码运行与打包

> 需要 Node.js `>= 22.5.0`（使用内置 `node:sqlite`）及 Windows .NET Framework 4.x（自带 `csc.exe`）。

```powershell
# 1. 本地启动服务
node src/server.mjs

# 2. 运行端到端自动化测试
node scripts/verify-e2e.mjs
node scripts/verify-multivendor.mjs
node scripts/verify-updater.mjs

# 3. 一键编译图形化安装包 Setup.exe + 便携包 ZIP + latest.json + SHA256SUMS.txt
powershell -ExecutionPolicy Bypass -File scripts/build-installer.ps1 -Version "1.1.0"
```

## 数据隐私与上游声明

- 所有本地对话索引表保存在程序目录 `data/modeldial-cache.sqlite` 中，仅在用户主动触发 API/Codex 检测或检查更新时发起对应网络请求。
- 指纹检测核心引擎与 90 模型指纹库源自开源项目 [ModelDial](https://modeldial.com/)（MIT License），详见 `engine/fingerprint-v1/NOTICE.txt`。

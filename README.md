<h1 align="center">
  <a href="https://github.com/kelly-create/Arca/releases"><img src="resources/build/icon.png" alt="Arca" width="72" valign="middle" /></a>
  <br />
  Arca
</h1>

<p align="center">
  <strong>多智能体并行开发桌面工作台 · Multi-Agent Parallel Development Workspace</strong>
</p>

<p align="center">
  <a href="https://github.com/kelly-create/Arca/releases"><img src="https://img.shields.io/github/v/release/kelly-create/Arca?style=flat&label=Release&color=2563EB" alt="Latest Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-08C?style=flat" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-4493F8?style=flat" alt="Platforms: Windows, macOS, Linux" />
</p>

<p align="center">
  <a href="#中文简介">中文</a> · <a href="#english">English</a> · <a href="https://github.com/kelly-create/Arca/releases">下载安装 / Downloads</a> · <a href="./docs/readme/README.zh-CN.md">独立中文说明</a>
</p>

---

## 中文简介

**Arca** 是一个面向多 AI 编程智能体协作与并行开发的桌面工作台。你可以把常用的命令行智能体、本地/远程开发机、Git 工作树与终端统一组织在同一个界面中，同时以本地优先和隐私优先为默认原则。

### 核心特性

- **多智能体协同与编排**：支持接入你自己的 AI 编程工具（如 Codex、Claude Code、OpenCode、Antigravity 等），在一个工作台内并发派发任务、交叉 Review 与集中跟进结果。
- **Git 工作树并行开发**：为不同任务快速创建隔离的工作树与分支，内置终端、代码差异视图与文件编辑，减少频繁切分支带来的上下文切换成本。
- **本地与远程无缝衔接**：支持本地环境、WSL 与远程 SSH 主机工作流，统一管理多项目与多终端会话。
- **本地优先与隐私可控**：默认关闭个人云账号登录引导、推广弹窗与遥测诊断数据上报，专注纯粹的本地开发体验；所有功能开关统一由 [`src/shared/arca-features.ts`](./src/shared/arca-features.ts) 管理。
- **独立安装包与自动更新**：提供 Windows 64 位 NSIS 安装程序（支持自定义安装路径），并通过本仓库 Releases 提供应用内增量检测与自动更新。

### 下载与安装（Windows）

1. 前往 [Releases 页面](https://github.com/kelly-create/Arca/releases) 下载最新版 `arca-windows-setup.exe`。
2. 如需核对文件完整性，可下载同版本下的 `SHA256SUMS.txt` 进行校验：
   ```powershell
   Get-FileHash .\arca-windows-setup.exe -Algorithm SHA256
   ```
3. 运行安装程序，按向导选择安装目录即可；安装完成后可在应用内直接通过「检查更新」升级后续版本。

> 说明：Windows 安装包当前未附加商业代码签名，首次运行时如遇 Windows SmartScreen 提示，核对 SHA-256 一致后选择「仍要运行」即可。

### 许可证

本项目遵循 [MIT License](./LICENSE) 开源许可。

---

## English

**Arca** is a desktop workspace built for parallel, multi-agent software development. It brings your own AI coding agents, Git worktrees, terminals, and local or remote machines together in a single interface—with local-first defaults and strict privacy controls.

### Key Features

- **Multi-Agent Orchestration**: Bring your preferred AI coding agents (such as Codex, Claude Code, OpenCode, Antigravity, and more) to split work, run parallel tasks, perform cross-agent code reviews, and track progress in one place.
- **Parallel Git Worktrees**: Spin up isolated Git worktrees per task with integrated terminals, diff inspection, and file views—no disruptive branch switching.
- **Local & Remote Ready**: Work seamlessly across local workspaces, WSL, and remote SSH hosts from a unified desktop UI.
- **Privacy-First Defaults**: Personal cloud account prompts, promotional banners, and telemetry/diagnostic uploads are disabled by default. Feature behavior is centrally configured in [`src/shared/arca-features.ts`](./src/shared/arca-features.ts).
- **Windows Installer & Self-Updates**: Ships with a customizable Windows x64 NSIS installer (selectable install directory) and in-app automatic updates powered directly by this repository's GitHub Releases.

### Download & Install (Windows)

1. Download the latest `arca-windows-setup.exe` from the [Releases page](https://github.com/kelly-create/Arca/releases).
2. Optionally verify the installer checksum against `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash .\arca-windows-setup.exe -Algorithm SHA256
   ```
3. Run the installer and pick your preferred installation directory. Future updates can be installed directly via in-app update checks.

> Note: Windows installers are currently unsigned. If Windows SmartScreen displays a warning on first launch, verify the SHA-256 checksum and choose **Run anyway**.

### License

Released under the [MIT License](./LICENSE).

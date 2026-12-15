<h1 align="center">
  <a href="https://github.com/kelly-create/Arca/releases"><img src="../../resources/build/icon.png" alt="Arca" width="72" valign="middle" /></a>
  <br />
  Arca
</h1>

<p align="center">
  <strong>多智能体并行开发桌面工作台</strong>
</p>

<p align="center">
  <a href="https://github.com/kelly-create/Arca/releases"><img src="https://img.shields.io/github/v/release/kelly-create/Arca?style=flat&label=Release&color=2563EB" alt="Latest Release" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/License-MIT-08C?style=flat" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-4493F8?style=flat" alt="Platforms: Windows, macOS, Linux" />
</p>

<p align="center">
  <a href="../../README.md">返回中英双语主页 (README)</a> · <a href="https://github.com/kelly-create/Arca/releases">下载安装</a>
</p>

---

## 简介

**Arca** 是一个面向多 AI 编程智能体协作与并行开发的桌面工作台。你可以把常用的命令行智能体、本地/远程开发机、Git 工作树与终端统一组织在同一个界面中，同时默认保持本地优先与隐私可控。

## 核心特性

- **多智能体协同与编排**：接入你自己的 AI 编程工具（如 Codex、Claude Code、OpenCode、Antigravity 等），在一个工作台内并发执行任务、互相 Review 并统一验收结果。
- **Git 工作树并行开发**：为每个任务创建独立 Git 工作树与分支，集成终端、差异对比和文件编辑，告别频繁切换分支的干扰。
- **本地与远程无缝衔接**：支持本地工程、WSL 及远程 SSH 主机工作流，统一管理多项目与多终端会话。
- **本地优先与隐私可控**：默认关闭个人云账号登录引导、推广提醒及遥测诊断上报，所有开关集中于 [`src/shared/arca-features.ts`](../../src/shared/arca-features.ts)。
- **Windows 安装包与自动更新**：提供支持自定义安装路径的 Windows x64 安装程序，并支持直接通过本仓库 Releases 进行应用内自动检测与升级。

## 下载与安装（Windows）

1. 前往 [GitHub Releases](https://github.com/kelly-create/Arca/releases) 下载最新版 `arca-windows-setup.exe`。
2. 如需校验完整性，下载同版本下的 `SHA256SUMS.txt` 并执行：
   ```powershell
   Get-FileHash .\arca-windows-setup.exe -Algorithm SHA256
   ```
3. 运行安装程序，选择目标安装目录完成安装；后续版本可直接在应用内点击「检查更新」完成升级。

> 说明：安装包当前未附加商业代码签名，首次运行时如遇 Windows SmartScreen 提示，确认 SHA-256 校验通过后选择「仍要运行」即可。

## 许可证

本项目基于 [MIT License](../../LICENSE) 开源。

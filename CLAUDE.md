# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Nocterm 是一个 AI 驱动的智能 SSH 客户端平台（类似 Termius + AI Agent）。本仓库是 Tauri v2 桌面客户端，Java 后端在 `nocterm-server` 仓库。

技术架构和实现步骤详见 [docs/architecture.md](docs/architecture.md)。UI 设计图在 `ui/index.html`（浏览器打开预览）。

## Commands

```bash
pnpm dev              # Vite dev server (localhost:1420)，日常开发用这个
pnpm tauri dev        # 启动 Tauri 桌面应用（开发模式）
pnpm build            # 构建前端
pnpm tauri build      # 构建完整桌面应用

pnpm check            # eslint + prettier + stylelint 全量检查
pnpm lint:fix         # eslint 自动修复
pnpm format           # prettier 格式化
pnpm stylelint:fix    # stylelint 自动修复
```

## 开发流程

任务清单在 [docs/frontend-tasks.md](docs/frontend-tasks.md)，按编号顺序执行。每个任务的流程：

1. **实现代码** — 按任务清单创建/修改文件
2. **代码检查** — `pnpm check`（ESLint + Prettier + Stylelint）
3. **功能验证** — 确认功能可运行、数据正确显示（非仅代码风格通过）
4. **更新任务清单** — 在 `docs/frontend-tasks.md` 中将 `- [ ]` 改为 `- [x]`
5. **等待用户确认** — 向用户汇报完成内容，等用户确认后再提交
6. **提交代码** — 用户确认后 `git add` + `git commit`

**注意**：

- 不要在用户确认前直接提交
- `pnpm check` 只是代码风格检查，不代表功能正确
- 涉及 UI 的任务需要实际运行验证

## Commit Convention

Conventional Commits（commitlint + husky + lint-staged）。类型：`feat`/`fix`/`docs`/`style`/`refactor`/`perf`/`test`/`build`/`ci`/`chore`/`revert`。subject 最长 100 字符。

## Architecture

详见 [docs/architecture.md](docs/architecture.md)，以下是开发要点：

### 各层职责

- **Rust 层（src-tauri/）**：桌面壳（窗口、托盘、打包），不写业务逻辑
- **React 前端（src/）**：所有业务 UI，通过 HTTP/WebSocket 调 Java 后端
- **Java 后端（nocterm-server）**：SSH、终端管理、AI Agent、数据持久化

### 前端架构

按角色分层：壳 → 页面 → 组件 → 共享。目录结构详见 [docs/architecture.md § 7.3](docs/architecture.md#73-目录结构)。

- **布局（layouts/）**：AppShell、TopBar、ActivityBar、Sidebar、AIPanel、StatusBar
- **页面（views/）**：ConnectionsView、SFTPView、MonitorView、SnippetsView
- **组件（components/）**：connection、terminal、ai、sftp、monitor、snippets
- **共享（shared/）**：components、hooks、api、store、styles、utils、types
- **路由**：react-router-dom，`AppShell` 为 Layout，Activity Bar 各项对应子路由（`/connections`、`/sftp/:id`、`/monitor`、`/snippets`）
- **命名**：组件 PascalCase，hook `use` 前缀，store/api/types 文件加模块前缀（如 `connection-store.ts`）

### 前端与 Tauri 解耦原则

业务代码不得直接 import `@tauri-apps/api`。如需 Tauri 特有能力，通过独立模块封装。当前 `lib/commands.ts` 中的 Tauri IPC 调用是演示代码，后续接入后端 API 时替换为 HTTP 调用。

## Code Style

- ESLint flat config + TypeScript + React + Prettier
- 2 空格、单引号、分号、trailing comma (es5)、100 字符行宽
- 未使用参数用 `_` 前缀允许
- JSX 不需要 import React（react-jsx transform）
- CSS 使用 CSS Modules（`*.module.css`），全局变量在 `shared/styles/variables.css`
- 复杂交互组件（Modal、ContextMenu、Dropdown）使用 Radix UI headless 原语提供行为层，样式由 CSS Modules 控制
- 测试文件与被测文件同目录，命名 `*.test.ts(x)`，用 Vitest

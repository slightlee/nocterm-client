# Nocterm Client

Nocterm 是一个 AI 驱动的桌面终端客户端，提供远程 SSH 终端、本地终端、连接管理和 AI 辅助运维能力。

## 功能

- 远程 SSH 终端和本地终端
- 连接管理、连接分组、连接状态同步
- 多终端标签页和 xterm.js 终端渲染
- AI 对话、会话历史、上下文感知命令辅助
- 工具调用确认、状态展示和结果回传
- 可折叠侧栏、AI 面板、主题和窗口拖拽体验

## 当前进度

已完成：

- 桌面应用骨架：Tauri + React + TypeScript + Vite
- 主界面布局：ActivityBar、Sidebar、Workspace、AIPanel、StatusBar
- 路由：Connections、SFTP、Monitor、Snippets
- 连接模块：本地连接配置、连接列表、分组、新建/编辑连接
- 终端模块：远程 SSH 终端、本地终端、终端 Tab、尺寸同步和输出缓冲
- AI 模块：SSE 流式对话、工具调用卡片、审批操作和客户端结果回传

占位/后续完善：

- SFTP、Monitor、Snippets 视图当前保留入口，功能继续迭代。
- 备份与恢复菜单当前保留入口，具体导入/导出能力继续迭代。

## 架构

Nocterm 由桌面客户端和后端服务组成：

- 客户端基于 React、TypeScript 和 Tauri，负责终端界面、连接交互和桌面能力。
- 后端基于 Java 和 Spring Boot，负责连接元数据、AI 会话、工具审批和审计。
- 终端输入输出由客户端承载，AI 命令辅助在当前终端上下文中完成。

前端按功能域组织代码：

```txt
src/
  layouts/       应用外壳：左侧导航、侧栏、工作区、AI 面板、状态栏
  views/         路由视图：Connections、SFTP、Monitor、Snippets
  components/
    ai/         AI 面板、流式对话、工具调用展示
    connection/ 连接管理
    terminal/   终端标签页和 Tauri 终端桥接
  shared/       通用组件、hooks、API 和状态
src-tauri/      Tauri/Rust 桌面能力
```

核心模块：

- `components/connection`：连接配置、连接分组、本地连接存储和连接状态。
- `components/terminal`：终端会话状态、远程 SSH 终端、本地终端和终端 UI 事件。
- `components/ai`：AI 请求、SSE 流处理、消息状态、工具调用确认和结果回传。
- `shared`：HTTP 客户端、Toast、ErrorBoundary、ResizeHandle、主题和快捷键。

## 开发命令

```bash
pnpm install
```

本地开发需要同时启动后端服务。前端通过 HTTP/SSE 调用后端 API，桌面端通过 Tauri IPC 打开远程 SSH 终端或本地终端。

启动桌面客户端：

```bash
pnpm tauri dev
```

仅启动浏览器 UI：

```bash
pnpm dev
```

检查和构建：

```bash
pnpm lint
pnpm build
```

构建桌面应用：

```bash
pnpm tauri build
```

仅构建 Rust：

```bash
cd src-tauri
cargo build
```

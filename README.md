# Nocterm Client

Nocterm Client 是一个面向运维和开发场景的桌面终端客户端，提供本地终端、远程 SSH 终端、连接管理、SFTP 文件管理、服务器监控和 AI 辅助能力。

当前仓库仅包含 Nocterm 的桌面客户端代码。AI 对话、模型目录、会话管理和工具审计等能力需要连接兼容的 Nocterm AI 服务。

## 当前状态

当前版本定位为：

```text
0.1.0-beta.1 macOS 内测版
```

已支持：

- macOS 桌面客户端
- 本地终端和远程 SSH 终端
- 连接管理、连接分组和本地 SQLite 持久化
- SFTP 文件浏览、上传、下载和基础文件操作
- 服务器监控范围管理和错峰采集
- AI 面板、流式对话、模型选择、工具调用确认和结果回传
- 后端服务未连接时的 AI 功能降级提示

暂未支持：

- Windows 生产可用版本
- Linux 生产可用版本
- 客户端内置 AI 服务
- 自动更新

## 产品截图

![Nocterm 工作区](docs/images/nocterm-workspace.png)

![Nocterm SFTP 文件管理](docs/images/nocterm-sftp.png)

![Nocterm 服务器监控](docs/images/nocterm-monitor.png)

## 平台支持

| 平台    | 状态     | 说明                                       |
| ------- | -------- | ------------------------------------------ |
| macOS   | 内测支持 | 当前主要验证平台                           |
| Windows | 暂未支持 | 凭据存储、SSH/SFTP、终端和打包流程仍需适配 |
| Linux   | 暂未支持 | 需要补充凭据存储、系统依赖和打包验证       |

当前 Windows 和 Linux 可能可以启动部分界面，但核心能力尚未完整适配，不建议作为可用版本发布。

## AI 服务

Nocterm Client 的基础终端能力可以本地运行。AI 功能需要连接兼容的 Nocterm AI 服务。

默认 AI 服务地址：

```text
http://localhost:8091
```

如果服务未启动，客户端仍可继续使用：

- 本地终端
- 远程 SSH 终端
- 连接管理
- SFTP 文件管理
- 服务器监控

AI 面板会提示服务未连接，并禁用 AI 输入。后续版本会提供服务地址设置项。

## 功能

- 本地终端和远程 SSH 终端
- 多终端标签页和 xterm.js 终端渲染
- 连接管理、连接分组和连接数据本地存储
- SFTP 文件浏览、上传、下载、重命名、删除和新建目录
- 服务器监控采集和监控范围管理
- AI 对话、会话历史、上下文感知命令辅助
- 工具调用确认、状态展示和结果回传
- 可折叠侧栏、AI 面板、主题和窗口拖拽体验

## 架构

前端按功能域组织代码：

```text
src/
  layouts/        应用外壳：左侧导航、侧栏、工作区、AI 面板、状态栏
  views/          路由视图：Connections、SFTP、Monitor、Snippets、Settings
  components/
    ai/           AI 面板、流式对话、模型选择、工具调用展示
    connection/   连接管理、连接分组、本地连接存储
    monitor/      监控范围、采集调度、监控视图模型
    sftp/         本地和远程文件管理
    terminal/     终端标签页和 Tauri 终端桥接
  shared/         通用组件、hooks、API、配置、状态和工具函数
src-tauri/        Tauri/Rust 桌面能力
```

核心模块：

- `components/connection`：连接配置、连接分组、本地连接存储和连接状态。
- `components/terminal`：本地终端、远程 SSH 终端、终端会话状态和终端 UI 事件。
- `components/sftp`：SFTP 文件浏览、传输、反馈和本地文件操作。
- `components/monitor`：监控范围配置、错峰采集和监控视图模型。
- `components/ai`：AI 请求、SSE 流处理、消息状态、工具调用确认和结果回传。
- `shared`：HTTP 客户端、ErrorBoundary、ResizeHandle、主题、配置和快捷键。
- `src-tauri`：本地 SQLite、系统凭据、SSH/SFTP、终端 PTY 和 Tauri IPC。

## 开发环境

要求：

- Node.js
- pnpm
- Rust
- Tauri v2 所需系统依赖

安装依赖：

```bash
pnpm install
```

启动桌面客户端：

```bash
pnpm tauri dev
```

仅启动浏览器 UI：

```bash
pnpm dev
```

检查代码：

```bash
pnpm check
```

构建 Web 产物：

```bash
pnpm build
```

构建 macOS 桌面包：

```bash
pnpm package:mac
```

构建产物位于：

```text
src-tauri/target/release/bundle/
```

更多打包、版本升级和发布流程详见 [构建与发布文档](./docs/build-and-release.md)。

## 配置

开发和生产默认 AI 服务地址通过环境变量配置：

```text
VITE_API_BASE_URL=http://localhost:8091
```

如果未配置或配置为空，客户端会回退到内置默认地址。

## 开源协议

Nocterm Client 使用 Apache License 2.0 开源。

Copyright 2026 Nocterm contributors.

详见 [LICENSE](./LICENSE)。

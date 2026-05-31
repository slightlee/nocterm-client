# Nocterm 技术架构文档

> 版本：0.1.0 | 更新日期：2026-05-30
>
> 本文档定义 Nocterm 的系统架构、技术选型和设计规范。
> 实现计划见 [roadmap.md](roadmap.md)。

---

## 目录

1. [引言](#1-引言)
2. [架构总览](#2-架构总览)
3. [技术选型](#3-技术选型)
4. [系统架构](#4-系统架构)
5. [前端架构](#5-前端架构)
6. [后端架构](#6-后端架构)
7. [接口契约](#7-接口契约)
8. [数据架构](#8-数据架构)
9. [安全架构](#9-安全架构)
10. [部署架构](#10-部署架构)
11. [非功能性需求](#11-非功能性需求)
12. [术语表](#12-术语表)

---

## 1. 引言

### 1.1 文档目的

本文档面向开发团队，作为 Nocterm 项目的技术设计基线。所有开发工作应以此文档为架构约束，偏离时需更新文档或记录决策。

### 1.2 项目概述

Nocterm 是一个 **AI 驱动的智能 SSH 客户端平台**，类似 Termius + AI Agent 能力。

**核心能力：**

- SSH 连接远程服务器，终端操作
- AI Agent 辅助运维：排查问题、分析日志、安装工具、执行命令
- 连接配置管理（云端同步、多设备共享）
- 用户体系（注册/登录/团队协作）

**产品形态：** 桌面客户端优先（Tauri），可扩展 Web 浏览器端。

### 1.3 设计原则

| 原则       | 说明                                                             |
| ---------- | ---------------------------------------------------------------- |
| 前后端分离 | 前端只做 UI 和交互，SSH/数据/AI 全在后端                         |
| Tauri 解耦 | 业务代码不依赖 `@tauri-apps/api`，可无缝迁移 Web 端              |
| 组件自包含 | 每个模块包含组件、状态、API、类型，修改不影响其他模块            |
| 分层清晰   | 壳（layouts）→ 页面（views）→ 组件（components）→ 共享（shared） |
| 渐进式实现 | 先跑通核心链路，再迭代完善                                       |

### 1.4 读者

- 前端开发：第 5、7 章
- 后端开发：第 6、7、8 章
- 全栈/架构：全文

---

## 2. 架构总览

### 2.1 系统上下文

```
┌─────────────────────────────────────────────────────────────┐
│                        用户（运维工程师）                      │
│                             │                                │
│                             ▼                                │
│  ┌────────────────────────────────────────────────────────┐  │
│  │              Nocterm 桌面客户端                         │  │
│  │              (Tauri + React + TypeScript)               │  │
│  └────────────────────────┬───────────────────────────────┘  │
│                           │ HTTP / WebSocket                  │
└───────────────────────────┼──────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────┐
│                 Nocterm 后端服务                              │
│                 (Java + Spring Boot)                         │
│                                                             │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐  │
│  │  连接管理    │  │  终端会话    │  │  AI Agent           │  │
│  │  SSH 会话    │  │  PTY I/O    │  │  ReAct / 工具调用   │  │
│  └──────┬──────┘  └──────┬──────┘  └─────────────────────┘  │
│         │                │                                   │
│         ▼                ▼                                   │
│  ┌──────────────────────────────────────────────────────┐   │
│  │              MySQL（连接配置、用户数据）                │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────┐
│                   远程服务器（SSH）                           │
│                   用户的 Linux/Unix 机器                      │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 架构分层

```
┌─────────────────────────────────────────────────┐
│              Tauri 桌面客户端                     │
│                                                 │
│  ┌─────────────────────────────────────────────┐│
│  │         React 前端（所有业务 UI）             ││
│  │  ┌──────────┐ ┌──────────┐ ┌────────────┐  ││
│  │  │ xterm.js │ │ 连接管理  │ │ AI 对话    │  ││
│  │  │ 终端渲染  │ │ 页面     │ │ 界面       │  ││
│  │  └──────────┘ └──────────┘ └────────────┘  ││
│  └─────────────────────┬───────────────────────┘│
│                        │ HTTP / WebSocket        │
│  ┌─────────────────────┴───────────────────────┐│
│  │         Rust 层（Tauri 壳）                  ││
│  │         · 原生窗口管理  · 系统托盘  · 打包   ││
│  └─────────────────────────────────────────────┘│
└────────────────────────┬────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────┐
│              Java 后端（平台核心）                 │
│  ┌──────────┐ ┌──────────┐ ┌────────────────┐  │
│  │ 连接管理  │ │ 终端会话  │ │ AI Agent 服务  │  │
│  └──────────┘ └──────────┘ └────────────────┘  │
│  ┌──────────┐ ┌──────────────────────────────┐  │
│  │ MySQL    │ │ WebSocket 服务（终端推送）     │  │
│  └──────────┘ └──────────────────────────────┘  │
└─────────────────────────────────────────────────┘
```

### 2.3 职责边界

| 层               | 职责                                                    | 不做什么                                      |
| ---------------- | ------------------------------------------------------- | --------------------------------------------- |
| Rust 层（Tauri） | 原生窗口管理、系统托盘、桌面打包                        | 不写业务逻辑，不调后端 API                    |
| React 前端       | 所有业务 UI、状态管理、调后端 API、xterm.js 终端渲染    | 不直接建立 SSH 连接，不依赖 `@tauri-apps/api` |
| Java 后端        | SSH 连接管理、终端会话、AI Agent、数据持久化、WebSocket | 不管 UI 渲染                                  |
| MySQL            | 连接配置、用户数据持久化                                | —                                             |
| 远程服务器       | 用户的 Linux/Unix 目标机器                              | —                                             |

---

## 3. 技术选型

### 3.1 客户端（nocterm-client）

| 技术             | 版本 | 用途                                  | 选型理由                         |
| ---------------- | ---- | ------------------------------------- | -------------------------------- |
| Tauri            | 2.x  | 桌面壳：窗口管理、系统托盘、打包分发  | 轻量、跨平台、Rust 生态          |
| React            | 18.x | UI 框架                               | 生态成熟、团队熟悉               |
| TypeScript       | 5.x  | 类型安全                              | 减少运行时错误                   |
| Vite             | 5.x  | 构建工具                              | 快速 HMR、原生 ESM               |
| react-router-dom | 7.x  | 路由                                  | React 官方推荐                   |
| Zustand          | 5.x  | 状态管理                              | 轻量、支持持久化、无 boilerplate |
| xterm.js         | 5.x  | 终端渲染                              | Web 终端事实标准                 |
| Radix UI         | 1.x  | Headless UI 原语（Modal/Menu/Select） | 无障碍 + 键盘导航，零样式入侵    |
| pnpm             | 8.x  | 包管理                                | 快速、磁盘高效                   |

**UI 组件策略**：样式统一用 CSS Modules，复杂交互组件（Modal、ContextMenu、Dropdown、Tooltip）使用 Radix UI 的 headless 原语提供行为层（焦点陷阱、键盘导航、aria 属性），样式完全由 CSS Modules 控制。按需引入独立小包，不引入完整 UI 框架。

### 3.2 后端（nocterm-server）

| 技术               | 版本  | 用途               | 选型理由                        |
| ------------------ | ----- | ------------------ | ------------------------------- |
| Java               | 17    | 运行时             | LTS、record/sealed 类支持       |
| Spring Boot        | 3.4.x | 后端框架           | 企业级标准、生态丰富            |
| JSch (mwiede fork) | 0.2.x | SSH 连接与终端管理 | 原版 JSch 维护 fork，支持新算法 |
| MyBatis Plus       | 3.x   | ORM                | 简化 CRUD、代码生成             |
| MySQL              | 8.x   | 关系型数据库       | 成熟稳定、JSON 支持             |
| WebSocket          | —     | 终端实时数据推送   | 全双工、低延迟                  |
| Spring AI          | 1.1.x | AI Agent 编排      | Spring 生态集成、ReAct 支持     |

---

## 4. 系统架构

### 4.1 Rust 层（Tauri 壳）

Rust 层很薄，可能只有几十行配置代码，但它是"网页"变成"桌面应用"的关键。

**职责：**

- 原生窗口管理（标题栏、窗口控制）
- 系统托盘（最小化到后台）
- 桌面应用打包（.app / .exe / .msi）
- 全局快捷键、文件拖拽、通知推送

**约束：** 不写业务逻辑，不直接调用后端 API。

### 4.2 前后端通信模型

```
┌──────────────┐                           ┌──────────────┐
│   React 前端  │                           │  Java 后端   │
│              │   REST（生命周期管理）       │              │
│  connection  │ ─────────────────────────→ │  连接 CRUD   │
│  terminal    │ ─────────────────────────→ │  open/close  │
│              │                            │              │
│              │   WebSocket（实时 I/O）      │              │
│  xterm.js    │ ←────────────────────────→ │  终端推送    │
│              │                            │              │
│              │   轮询（状态同步）           │              │
│  connection  │ ──────── 每 30s ─────────→ │  list + status│
└──────────────┘                            └──────────────┘
```

- **REST API**：请求-响应式操作（连接 CRUD、打开/关闭终端）
- **WebSocket**：终端实时 I/O（键盘输入、SSH 输出、窗口 resize）
- **轮询**：连接状态同步（每 30s 刷新一次）

### 4.3 错误处理策略

| 场景                | 处理方式                                                                          |
| ------------------- | --------------------------------------------------------------------------------- |
| REST API 请求失败   | `http-client.ts` 统一拦截，返回 `{ code, message, data }`，各模块自行处理 UI 提示 |
| WebSocket 断连      | `ws-manager.ts` 自动重连（指数退避，最多 5 次），UI 显示连接状态指示              |
| 终端 WebSocket 异常 | 后端推送 `TerminalError` 消息，前端 Error Banner 提示 + 重连按钮                  |
| AI 对话超时         | 前端设置合理超时时间，超时后提示用户重试                                          |
| 组件渲染异常        | View 级别 Error Boundary 捕获，局部降级，不影响其他区域                           |

---

## 5. 前端架构

### 5.1 分层模型

按角色分层：壳 → 页面 → 组件 → 共享。

```
layouts/    壳：固定布局，不随路由变化（AppShell、TopBar、ActivityBar、Sidebar、AIPanel、StatusBar）
views/      页面：每个路由对应一个 View（ConnectionsView、SFTPView、MonitorView、SnippetsView）
components/ 组件：被 View 或 Layout 复用（connection、terminal、ai、sftp、monitor、snippets）
shared/     共享：跨层复用的通用能力（components、hooks、api、store、styles、utils、types）
```

**判断标准：**

| 判断条件                       | 放哪里               | 示例                         |
| ------------------------------ | -------------------- | ---------------------------- |
| 是路由页面                     | `views/`             | ConnectionsView、MonitorView |
| 是 AppShell 的一部分           | `layouts/`           | TopBar、AIPanel              |
| 没有路由，被 View 或 Layout 用 | `components/xxx/`    | Terminal、ChatMessages       |
| 被多处复用的通用组件           | `shared/components/` | Modal、ContextMenu           |

### 5.2 路由策略

使用 react-router-dom 管理页面路由。`AppShell` 作为 Layout 组件，中间区域通过 `<Outlet>` 切换子路由。

```typescript
const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Navigate to="/connections" replace /> },
      { path: 'connections', element: <ConnectionsView /> },
      { path: 'sftp', element: <SFTPView /> },
      { path: 'monitor', element: <MonitorView /> },
      { path: 'snippets', element: <SnippetsView /> },
    ],
  },
]);
```

**路由与 Activity Bar 对应：**

| Activity Bar | 路由           | 说明                                          |
| ------------ | -------------- | --------------------------------------------- |
| Connections  | `/connections` | ConnectionList (Sidebar) + Terminal (Content) |
| SFTP         | `/sftp`        | 独立视图，用户自行选择连接                    |
| Monitor      | `/monitor`     | 无 Sidebar，卡片网格                          |
| Snippets     | `/snippets`    | 无 Sidebar，片段管理                          |
| Settings     | 无路由         | Modal 弹窗                                    |

**设计决策：**

- **URL 驱动**：URL 反映当前视图，刷新不丢失，支持深链接
- **AI Panel 不走路由**：AppShell 内的持久面板，`⌘⇧A` 折叠/展开，采用持久会话模型
- **Sidebar 跟随路由变化**：内部根据 `useLocation()` 条件渲染不同 panel
- **SFTP 独立于终端**：SFTP 从用户选择的连接 SSH Session 开 sftp channel，不跟终端 Tab 联动

### 5.3 布局模型

```
AppShell (flex column, 100vh)
├── TopBar                        固定，始终显示
├── Main (flex row)
│   ├── ActivityBar               固定，始终显示 (48px)
│   ├── Sidebar                   条件显示，路由决定 (240px, 可折叠)
│   ├── ResizeHandle              条件显示
│   ├── Content (<Outlet />)      路由页面
│   ├── ResizeHandle              固定
│   └── AIPanel                   固定，始终显示 (默认 400px, 可拖拽 300~600px, 可折叠)
└── StatusBar                     固定，始终显示
```

| 区域        | 归属     | 始终存在     | 说明                             |
| ----------- | -------- | ------------ | -------------------------------- |
| TopBar      | AppShell | 是           | Logo、Quick Connect、Toggle 按钮 |
| ActivityBar | AppShell | 是           | 左侧图标导航                     |
| StatusBar   | AppShell | 是           | 连接状态、编码、版本             |
| AIPanel     | AppShell | 是（可折叠） | 全局面板，不属于任何路由         |
| Sidebar     | AppShell | 路由决定     | 容器组件，内容由当前路由注入     |
| Content     | 路由页面 | 路由决定     | `<Outlet />` 渲染当前 View       |

### 5.4 目录结构

```
src/
├── layouts/                          # 壳
│   ├── AppShell.tsx                  # 整体布局，<Outlet />
│   ├── TopBar.tsx
│   ├── ActivityBar.tsx
│   ├── Sidebar.tsx                   # 容器（折叠、拖拽），内容由 useLocation() 决定
│   ├── AIPanel.tsx                   # 全局面板，内部用 components/ai
│   ├── StatusBar.tsx
│   └── index.ts
│
├── views/                            # 页面
│   ├── ConnectionsView.tsx           # /connections
│   ├── SFTPView.tsx                  # /sftp
│   ├── MonitorView.tsx               # /monitor
│   ├── SnippetsView.tsx              # /snippets
│   └── index.ts
│
├── components/                       # 组件
│   ├── connection/                   # 连接相关
│   │   ├── ConnectionList.tsx
│   │   ├── ConnectionItem.tsx
│   │   ├── ConnectionGroup.tsx
│   │   ├── NewConnectionModal.tsx
│   │   ├── connection-store.ts
│   │   ├── connection-api.ts
│   │   └── index.ts
│   ├── terminal/                     # 终端相关
│   │   ├── Terminal.tsx
│   │   ├── TerminalTabs.tsx
│   │   ├── FloatingAIButton.tsx
│   │   ├── terminal-store.ts
│   │   └── index.ts
│   ├── ai/                           # AI 相关
│   │   ├── ChatMessages.tsx
│   │   ├── ChatInput.tsx
│   │   ├── ModelSelector.tsx
│   │   ├── SessionHistory.tsx
│   │   ├── ai-store.ts
│   │   ├── ai-api.ts
│   │   └── index.ts
│   ├── sftp/                         # SFTP 相关
│   │   ├── FileList.tsx
│   │   ├── FileRow.tsx
│   │   ├── TransferProgress.tsx
│   │   └── index.ts
│   ├── monitor/                      # 监控相关
│   │   ├── ServerCard.tsx
│   │   ├── StatBar.tsx
│   │   └── index.ts
│   └── snippets/                     # 片段相关
│       ├── SnippetsPanel.tsx
│       ├── SnippetModal.tsx
│       ├── snippet-store.ts
│       └── index.ts
│
├── shared/                           # 跨层复用
│   ├── components/
│   │   ├── Modal.tsx
│   │   ├── ContextMenu.tsx
│   │   ├── EmptyState.tsx
│   │   ├── ResizeHandle.tsx
│   │   ├── ErrorBoundary.tsx
│   │   └── index.ts
│   ├── hooks/
│   │   ├── useTheme.ts
│   │   ├── useKeyboard.ts
│   │   ├── useResize.ts
│   │   └── index.ts
│   ├── api/
│   │   ├── http-client.ts
│   │   └── ws-manager.ts
│   ├── store/
│   │   └── useAppStore.ts
│   ├── styles/
│   │   ├── variables.css
│   │   ├── reset.css
│   │   └── global.css
│   ├── utils/
│   │   ├── event-bus.ts
│   │   └── format.ts
│   └── types/
│       └── index.ts
│
├── router/
│   └── index.tsx
│
└── main.tsx
```

### 5.5 状态管理

**分层策略：**

- 全局状态（`shared/store/useAppStore.ts`）：主题、侧边栏/AI 面板折叠状态
- 模块状态（`components/*/store.ts`）：各组件内部状态，互不引用
- 持久化：Zustand 持久化到 localStorage（主题、布局偏好、面板宽度等 UI 状态）
- 连接配置以后端 MySQL 为准，不存 localStorage

**模块间通信：**

通过 Event Bus（`shared/utils/event-bus.ts`）发布/订阅，保持模块解耦。典型事件：

- `terminal:send-to-ai` — 终端选中文本发送到 AI 输入框
- `connection:open-terminal` — 连接列表点击打开终端 Tab

### 5.6 样式方案

使用 **CSS Modules**（`*.module.css`）。

- 局部作用域，避免类名冲突
- 零运行时开销（比 CSS-in-JS 性能好）
- Vite 原生支持
- 全局变量定义在 `src/shared/styles/variables.css`
- 暗色/亮色主题通过 CSS 变量 + `data-theme` 属性切换

### 5.7 命名规范

| 项目          | 规范                      | 示例                       |
| ------------- | ------------------------- | -------------------------- |
| 目录名        | kebab-case                | `components/connection/`   |
| 组件文件      | PascalCase                | `ConnectionList.tsx`       |
| Hook 文件     | camelCase，use 前缀       | `useConnections.ts`        |
| Store 文件    | kebab-case，`-store` 后缀 | `connection-store.ts`      |
| API 文件      | kebab-case，`-api` 后缀   | `connection-api.ts`        |
| 类型文件      | kebab-case，`-types` 后缀 | `connection-types.ts`      |
| Barrel export | 每个目录一个 `index.ts`   | 统一导出该目录所有公开成员 |

### 5.8 现有代码迁移

| 现有文件                     | 去向                                 |
| ---------------------------- | ------------------------------------ |
| `layouts/MainLayout.tsx`     | 被 `layouts/AppShell.tsx` 替代，删除 |
| `pages/Home.tsx` 等          | 删除，替换为 `views/` 下的 View 组件 |
| `router/index.tsx`           | 重写，改为 AppShell + views 子路由   |
| `hooks/useTheme.ts`          | 移到 `shared/hooks/`                 |
| `stores/useAppStore.ts`      | 移到 `shared/store/`，只管全局状态   |
| `lib/ipc.ts` / `commands.ts` | 替换为 `shared/api/http-client.ts`   |

---

## 6. 后端架构

### 6.1 DDD 分层

```
nocterm-server/
├── nocterm-server-start          # 启动层：Spring Boot 入口、配置
├── nocterm-server-adapter        # 适配层：HTTP Controller
├── nocterm-server-api            # 应用层接口：Service 接口、DTO
├── nocterm-server-app            # 应用层实现：AppService、Assembler
├── nocterm-server-domain         # 领域层：Entity、ValueObject、Port、DomainService
├── nocterm-server-infrastructure # 基础设施层：SSH 适配、持久化、安全
└── nocterm-server-types          # 通用类型：枚举、异常、通用工具
```

**依赖方向：** adapter → api ← app → domain ← infrastructure（依赖倒置，domain 不依赖任何外层）

### 6.2 SSH 连接管理

`JschSessionManager` 按 `connectionId` 管理 SSH Session（`ConcurrentHashMap`）。

**能力：**

- 连通性检测（`checkConnectivity`）
- 建立/断开连接（`connect`/`disconnect`）
- 连接状态查询（`isConnected`）
- 认证方式：密码、私钥
- 凭据加密存储（AES/GCM）

**领域模型：**

- `ServerConnectionEntity`（充血模型）：连接名称、HostEndpointVO、用户名、AuthCredentialVO、连接状态
- `HostEndpointVO`（值对象）：host + port，构造时校验合法性
- `AuthCredentialVO`（值对象）：认证类型（密码/私钥）+ 凭据内容，不可变

### 6.3 终端会话管理

`JschTerminalAdapter` 管理终端 ChannelShell。

**工作模式：**

- 每个连接支持一个终端（重复打开返回已有 terminalId）
- 主链路：`readLoop` 直接推送到 WebSocket（`TerminalWebSocketHandler` 绑定 terminalId）
- 终端销毁时自动清理资源（`@PreDestroy`）

**WebSocket 端点：**

- `ws://host:port/ws/terminal?terminalId={terminalId}`
- 客户端发 `TerminalInput`/`TerminalResize`，服务端推 `TerminalOutput`/`TerminalError`

**REST 降级/调试接口：**

- `TerminalOutputBuffer`（环形缓冲区）仅用于 REST 降级模式
- `POST /terminal/write` 和 `POST /terminal/read` 保留，仅用于调试和 WebSocket 不可用时降级

### 6.4 AI Agent 服务

基于 Spring AI 实现 ReAct（Reasoning + Acting）循环。

**核心流程：**

1. 用户发送问题（可附带终端选中文本作为上下文）
2. AI Agent 进入 ReAct 循环：推理 → 选择工具 → 执行 → 观察结果 → 继续推理或返回答案
3. 流式响应推送到前端

**工具集：**

| 工具              | 权限等级 | 说明                             |
| ----------------- | -------- | -------------------------------- |
| `read_file`       | 只读     | 读取远程服务器文件内容           |
| `search_logs`     | 只读     | 搜索日志文件（grep 封装）        |
| `check_service`   | 只读     | 检查服务状态（systemctl/docker） |
| `execute_command` | 需确认   | 在指定服务器上执行 shell 命令    |
| `write_file`      | 需确认   | 写入远程服务器文件               |
| `install_package` | 需确认   | 安装软件包（apt/yum）            |

**工具执行安全模型：**

AI Agent 执行工具时必须遵循以下安全规则：

- **权限分层**：只读工具（`read_file`、`search_logs`、`check_service`）可直接执行；写入/执行类工具（`execute_command`、`write_file`、`install_package`）需要用户确认
- **用户确认**：写入/执行类工具调用前，前端弹出确认框，展示工具名、参数、目标服务器，用户确认后才执行
- **危险命令拦截**：`execute_command` 对命令做风险分级——高危命令（`rm -rf /`、`chmod 777`、`mkfs`、`dd` 等）直接拒绝，中危命令（`rm`、`kill`、`systemctl stop` 等）需二次确认
- **会话审计**：所有工具调用记录（工具名、参数、结果、时间戳）持久化到 MySQL，支持审计追溯
- **敏感输出脱敏**：工具返回结果中的密码、密钥等敏感信息自动脱敏
- **只读模式**：AI 会话支持设置为"只读模式"，禁止所有写入/执行类工具

**会话生命周期：**

AI 采用**持久会话模型**：

- 每次对话创建一个会话（`sessionId`），会话列表持久化到 MySQL
- 会话内消息保留完整上下文（用户消息、AI 推理、工具调用结果）
- 上下文窗口大小可配置，超限时截断早期消息（保留摘要）
- 用户可查看历史会话、切换会话、删除会话
- 前端 AI Panel 内通过 SessionHistory 组件管理会话列表

### 6.5 SFTP 文件管理

SFTP 从已有 SSH Session 开 `ChannelSftp`，独立于终端 Tab。

**核心操作：**

- 文件列表（`ls`）、上传（`put`）、下载（`get`）、删除（`rm`）、重命名（`rename`）
- 创建/删除目录（`mkdir`/`rmdir`）
- 文件权限修改（`chmod`）

**传输进度：**

- 大文件传输通过 WebSocket 推送进度事件
- 支持断点续传

### 6.6 监控数据采集

通过已建立的 SSH 连接执行命令采集服务器资源数据（`top`、`df`、`free` 等），定期轮询，前端以卡片网格展示。

---

## 7. 接口契约

### 7.1 统一返回结构

```typescript
interface ApiResponse<T> {
  code: string; // 如 "0000" 表示成功
  message: string; // 描述信息
  data: T; // 业务数据
}
```

### 7.2 REST API 清单

**连接管理：**

| 端点                                             | 方法 | 说明                       |
| ------------------------------------------------ | ---- | -------------------------- |
| `/api/v1/server-connection/create`               | POST | 创建连接（body: JSON）     |
| `/api/v1/server-connection/list`                 | GET  | 查询全部连接（含实时状态） |
| `/api/v1/server-connection/page?page=&size=`     | GET  | 分页查询                   |
| `/api/v1/server-connection/detail?connectionId=` | GET  | 查询单个连接               |
| `/api/v1/server-connection/update`               | POST | 更新连接（body: JSON）     |
| `/api/v1/server-connection/delete?connectionId=` | POST | 删除连接                   |

**会话管理：**

| 端点                                                      | 方法 | 说明            |
| --------------------------------------------------------- | ---- | --------------- |
| `/api/v1/server-session/connectivity/check?connectionId=` | POST | 检测 SSH 连通性 |
| `/api/v1/server-session/connect?connectionId=`            | POST | 建立 SSH 连接   |
| `/api/v1/server-session/disconnect?connectionId=`         | POST | 断开 SSH 连接   |

**终端管理：**

| 端点                     | 方法 | 说明                                            |
| ------------------------ | ---- | ----------------------------------------------- |
| `/api/v1/terminal/open`  | POST | 打开终端（body: JSON，返回 terminalId）         |
| `/api/v1/terminal/close` | POST | 关闭终端（body: JSON）                          |
| `/api/v1/terminal/write` | POST | 写入终端输入（调试/降级，正常走 WebSocket）     |
| `/api/v1/terminal/read`  | POST | 读取终端输出缓冲（调试/降级，正常走 WebSocket） |

**AI 对话：**

| 端点                              | 方法   | 说明                 |
| --------------------------------- | ------ | -------------------- |
| `/api/v1/ai/chat`                 | POST   | 发起对话（流式响应） |
| `/api/v1/ai/sessions`             | GET    | 会话列表             |
| `/api/v1/ai/sessions/{sessionId}` | DELETE | 删除会话             |

请求/响应结构：

```typescript
// POST /api/v1/ai/chat
interface AiChatReqDTO {
  sessionId?: string; // 可选，不传则新建会话
  message: string; // 用户消息
  context?: {
    // 可选上下文
    connectionId: string; // 来源终端的连接 ID
    terminalOutput: string; // 终端选中的文本
  };
  model: string; // 模型标识，如 "claude-sonnet-4-20250514"
}

// 流式响应（WebSocket 或 SSE），每条消息：
interface AiChatStreamChunk {
  sessionId: string;
  type: 'thinking' | 'text' | 'tool_call' | 'tool_result' | 'error' | 'done';
  content: string; // 文本内容 / 工具调用参数 / 错误信息
  toolName?: string; // type=tool_call 时的工具名
  toolResult?: string; // type=tool_result 时的执行结果
}

// GET /api/v1/ai/sessions
interface AiSessionDTO {
  sessionId: string;
  title: string; // 会话标题（首条消息摘要）
  model: string;
  createdAt: string;
  updatedAt: string;
}
```

**SFTP：**

| 端点                    | 方法 | 说明          |
| ----------------------- | ---- | ------------- |
| `/api/v1/sftp/list`     | POST | 列出目录内容  |
| `/api/v1/sftp/upload`   | POST | 上传文件      |
| `/api/v1/sftp/download` | GET  | 下载文件      |
| `/api/v1/sftp/mkdir`    | POST | 创建目录      |
| `/api/v1/sftp/delete`   | POST | 删除文件/目录 |

请求/响应结构：

```typescript
// POST /api/v1/sftp/list
interface SftpListReqDTO {
  connectionId: string;
  path: string; // 目录路径，如 "/home/user"
}

interface SftpListRespDTO {
  path: string;
  files: SftpFileDTO[];
}

interface SftpFileDTO {
  name: string;
  type: 'file' | 'directory' | 'symlink';
  size: number; // 字节
  permissions: string; // 如 "rwxr-xr-x"
  modifiedAt: string; // ISO 8601
  owner: string;
  group: string;
}

// POST /api/v1/sftp/upload
interface SftpUploadReqDTO {
  connectionId: string;
  remotePath: string; // 远程目标路径（含文件名）
  // 文件内容通过 multipart/form-data 传输
}

// GET /api/v1/sftp/download?connectionId=xxx&remotePath=/path/to/file
// 返回文件流（application/octet-stream）

// POST /api/v1/sftp/mkdir
interface SftpMkdirReqDTO {
  connectionId: string;
  path: string; // 新建目录路径
}

// POST /api/v1/sftp/delete
interface SftpDeleteReqDTO {
  connectionId: string;
  path: string; // 删除目标路径
  recursive: boolean; // 目录时是否递归删除
}
```

**服务器监控：**

| 端点                    | 方法 | 说明                   |
| ----------------------- | ---- | ---------------------- |
| `/api/v1/monitor/stats` | POST | 获取服务器资源数据     |
| `/api/v1/monitor/batch` | POST | 批量获取多台服务器数据 |

请求/响应结构：

```typescript
// POST /api/v1/monitor/stats
interface MonitorStatsReqDTO {
  connectionId: string;
}

interface MonitorStatsRespDTO {
  connectionId: string;
  connectionName: string;
  host: string;
  status: 'online' | 'offline';
  cpu: { usage: number; cores: number }; // usage: 0~100
  memory: { used: number; total: number }; // 单位 MB
  disk: { used: number; total: number }; // 单位 GB
  network: { rx: number; tx: number }; // 单位 KB/s
  uptime: number; // 秒
  load: [number, number, number]; // 1min, 5min, 15min
  collectedAt: string; // ISO 8601
}

// POST /api/v1/monitor/batch
interface MonitorBatchReqDTO {
  connectionIds: string[];
}

interface MonitorBatchRespDTO {
  servers: MonitorStatsRespDTO[];
}
```

> 后端 API 为 RPC 风格（动词在 URL 中），delete/connect/disconnect 等用 `@RequestParam` 传参。

### 7.3 终端通信协议

终端实时 I/O 走 WebSocket。正常主链路中，REST 仅用于生命周期管理（open/close）；调试/降级场景可使用 write/read。

**主链路（WebSocket）：**

```
POST /terminal/open  → 获取 terminalId
        ↓
ws://host:port/ws/terminal?terminalId={terminalId}  → 实时双向 I/O
        ↓
POST /terminal/close → 关闭终端
```

**消息格式：**

```typescript
// ====== 客户端 → 服务端 ======
interface TerminalInput {
  type: 'input';
  data: string; // 用户键盘输入
}

interface TerminalResize {
  type: 'resize';
  cols: number;
  rows: number; // xterm.js FitAddon 触发
}

// ====== 服务端 → 客户端 ======
interface TerminalOutput {
  type: 'output';
  data: string; // SSH ChannelShell 输出
}

interface TerminalError {
  type: 'error';
  message: string; // SSH 断连、会话异常等
}
```

> 消息中无需 `sessionId`/`terminalId`，WebSocket 连接本身与一个终端绑定。

**降级/调试接口（REST）：**

后端保留 `POST /terminal/write` 和 `POST /terminal/read` 接口，仅用于：

- WebSocket 不可用时的降级方案
- 开发调试（curl 直接测试终端）
- 不作为正常使用的主链路

### 7.4 终端 Tab 模型

**设计决策：一连接一终端。**

后端 `JschTerminalAdapter` 按 `connectionId` 去重，同一连接重复 `open` 返回已有 `terminalId`。前端 TerminalTabs 是**连接 Tab**（每个 Tab 对应一个不同的连接），不是同一连接的多个 shell。

如果后期需要同一连接多 shell（分屏、多窗口），后端需将 `connectionId → terminalId` 改为 `connectionId → Set<terminalId>`，届时再调整。

---

## 8. 数据架构

### 8.1 数据模型

**server_connection 表：**

| 字段            | 类型                  | 说明                                   |
| --------------- | --------------------- | -------------------------------------- |
| id              | BIGINT AUTO_INCREMENT | 主键                                   |
| connection_id   | VARCHAR               | 连接唯一标识（UUID）                   |
| connection_name | VARCHAR               | 连接名称                               |
| host            | VARCHAR               | 主机地址                               |
| port            | INT                   | SSH 端口                               |
| username        | VARCHAR               | 登录用户名                             |
| auth_type       | INT                   | 认证类型（1-密码，2-私钥）             |
| password        | VARCHAR               | 加密后的密码（AES/GCM）                |
| private_key     | TEXT                  | 加密后的私钥（AES/GCM）                |
| `group_name`    | VARCHAR               | 连接分组（如 "Production"、"Staging"） |
| remark          | VARCHAR               | 备注                                   |
| status          | INT                   | 连接状态（0-未连接，1-已连接）         |
| user_id         | VARCHAR               | 用户 ID                                |
| created_at      | DATETIME              | 创建时间                               |
| updated_at      | DATETIME              | 更新时间                               |

**领域模型与持久化映射：**

```
ServerConnectionEntity (领域层)
  ├── HostEndpointVO    → host + port
  ├── AuthCredentialVO  → auth_type + password/private_key
  └── status            → status

ServerConnectionPO (持久化层)
  └── 对应 MySQL server_connection 表
```

### 8.2 内存数据

| 数据         | 存储位置                                            | 说明                            |
| ------------ | --------------------------------------------------- | ------------------------------- |
| SSH Session  | `JschSessionManager.sessions` (ConcurrentHashMap)   | 按 connectionId 索引            |
| 终端会话     | `JschTerminalAdapter.terminals` (ConcurrentHashMap) | 按 terminalId 索引              |
| 终端输出缓冲 | `TerminalOutputBuffer`（环形缓冲区）                | REST 降级读取缓冲，主链路不使用 |

---

## 9. 安全架构

### 9.1 凭据存储

- 密码和私钥使用 AES/GCM 加密后存入 MySQL
- 加密工具：`PasswordEncryptor`（`nocterm-server-infrastructure`）
- 加密密钥来源：环境变量 `NOCTERM_SECRET_KEY`
- 生产环境必须设置 `NOCTERM_SECRET_KEY`，开发环境使用默认值

### 9.2 通信安全

- 本地开发：HTTP（localhost 安全）
- 生产部署：HTTPS（通过 Nginx 反向代理）

### 9.3 SSH 安全

- StrictHostKeyChecking 可配置（默认关闭，生产环境建议开启）
- 连接超时可配置（默认 10s）

### 9.4 用户认证

- 用户认证（JWT / Session）
- API 鉴权
- 敏感信息脱敏日志

---

## 10. 部署架构

### 10.1 开发环境

```
前端 Vite Dev Server (localhost:1420)
        │
        ▼
后端 Spring Boot (localhost:8091)
        │
        ▼
MySQL (localhost:3306/nocterm)
```

### 10.2 桌面应用打包

Tauri 打包为原生桌面应用：

- macOS：`.app` / `.dmg`
- Windows：`.exe` / `.msi`
- Linux：`.deb` / `.AppImage`

### 10.3 Web 部署

```
用户浏览器
    │
    ▼
Nginx（HTTPS + 静态资源 + 反向代理）
    │
    ├── / → React 前端（静态文件）
    └── /api → Spring Boot 后端
```

---

## 11. 非功能性需求

| 维度     | 要求                                  | 说明                |
| -------- | ------------------------------------- | ------------------- |
| 性能     | 终端输入延迟 < 50ms                   | WebSocket 模式下    |
| 性能     | 连接列表加载 < 200ms                  | REST API            |
| 可用性   | WebSocket 断连自动重连                | 指数退避，最多 5 次 |
| 可用性   | 组件崩溃局部降级                      | Error Boundary 隔离 |
| 可扩展性 | 新功能 = 新 View + 新 components 目录 | 组件自包含          |
| 可维护性 | 前端与 Tauri 解耦                     | 可迁移 Web 端       |
| 安全性   | 凭据加密存储                          | AES/GCM             |
| 安全性   | 生产环境 HTTPS                        | Nginx 反向代理      |

---

## 12. 术语表

| 术语         | 说明                                         |
| ------------ | -------------------------------------------- |
| PTY          | Pseudo Terminal，伪终端                      |
| ChannelShell | JSch 的 SSH Shell 通道                       |
| ChannelSftp  | JSch 的 SFTP 通道                            |
| ReAct        | Reasoning + Acting，AI Agent 的推理-执行循环 |
| Activity Bar | 左侧图标导航栏（类似 VS Code）               |
| AppShell     | 整体布局容器（TopBar + Main + StatusBar）    |
| View         | 路由页面组件（`views/` 目录下）              |
| Event Bus    | 模块间发布/订阅通信机制                      |
| CSS Modules  | 局部作用域的 CSS 方案                        |

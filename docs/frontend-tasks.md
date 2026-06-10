# Nocterm 前端任务清单

> 版本：0.1.0 | 更新日期：2026-05-30
>
> 基于 [architecture.md](architecture.md) 和 [ui/index.html](../ui/index.html) 设计图整理。
> 实现进度见 [roadmap.md](roadmap.md)。

---

## 现状

| 已完成    | 说明                                                |
| --------- | --------------------------------------------------- |
| 项目骨架  | Tauri + React + TypeScript + Vite                   |
| 代码规范  | ESLint、Prettier、Stylelint、commitlint、husky      |
| 路由系统  | Home、About、Settings（旧结构，需迁移）             |
| 状态管理  | Zustand + 持久化，主题切换                          |
| Tauri IPC | 演示用封装，后续替换为 HTTP                         |
| UI 设计图 | `ui/index.html`，GitHub Dark + VS Code 风格三栏布局 |

**当前代码结构**是旧的 `pages/` + `layouts/MainLayout`，需迁移到架构文档定义的 `layouts/` + `views/` + `components/` + `shared/` 分层。

---

## 第一步：App Shell（整体布局框架）

> 将现有页面替换为设计图的三栏布局，建立整体 UI 骨架。

- [x] **1.1 CSS 变量 & 全局样式** — `shared/styles/variables.css`、`reset.css`、`global.css`
  - 从 `ui/index.html` 提取 CSS 变量（暗色/亮色两套）、reset、字体定义
- [x] **1.2 AppShell 布局容器** — `layouts/AppShell.tsx` + `.module.css`
  - flex column 100vh，包含 TopBar + Main + StatusBar
  - Main 内含 ActivityBar / Sidebar / Content(`<Outlet>`) / AIPanel
- [x] **1.3 TopBar** — `layouts/TopBar.tsx` + `.module.css`
  - Logo + 应用名 + Quick Connect 输入框 + 右侧 Toggle 按钮（Sidebar / AI Panel）
- [x] **1.4 ActivityBar** — `layouts/ActivityBar.tsx` + `.module.css`
  - 左侧 48px 图标导航：Connections / SFTP / Monitor / Snippets
  - 底部 Settings，选中态左侧蓝色指示条
- [x] **1.5 Sidebar 容器** — `layouts/Sidebar.tsx` + `.module.css`
  - 可折叠（`⌘B`），宽度可拖拽（180~400px）
  - 内容由 `useLocation()` 条件渲染不同 panel
- [x] **1.6 AIPanel** — `layouts/AIPanel.tsx` + `.module.css`
  - 右侧可折叠（`⌘⇧A`），默认 400px，可拖拽 300~600px
  - Header + Messages + Input 三段式布局
- [x] **1.7 StatusBar** — `layouts/StatusBar.tsx` + `.module.css`
  - 连接数、编码格式、版本号
- [x] **1.8 ResizeHandle** — `shared/components/ResizeHandle.tsx`
  - 通用拖拽调整大小组件，Sidebar 和 AIPanel 复用
- [x] **1.9 ErrorBoundary** — `shared/components/ErrorBoundary.tsx`
  - AppShell 级别兜底，局部降级不影响其他区域
- [x] **1.10 键盘快捷键** — `shared/hooks/useKeyboard.ts`
  - `⌘B` 切换 Sidebar、`⌘⇧A` 切换 AI Panel、`⌘1~5` 切换 Activity Bar 项
- [x] **1.11 路由重写** — `router/index.tsx`
  - AppShell 为 Layout，子路由：`/connections`、`/sftp`、`/monitor`、`/snippets`
  - 默认重定向到 `/connections`
- [x] **1.12 全局 Store 扩展** — `shared/store/useAppStore.ts`
  - 新增：sidebarCollapsed、aiPanelCollapsed、sidebarWidth、aiPanelWidth
  - 持久化到 localStorage
- [x] **1.13 清理旧代码**
  - 删除 `pages/` 目录、`layouts/MainLayout.tsx`、`layouts/MainLayout.css`
  - 删除旧的 `hooks/`、`stores/`、`lib/`、`types/` 目录

---

## 第二步：连接管理

> 完成连接配置的 CRUD，对接后端 API，实现连接状态同步。

- [x] **2.1 连接类型定义** — `components/connection/connection-types.ts`
  - `ServerConnection`、`ConnectionGroup`、`AuthType`（密码/私钥）等 TS 类型
- [x] **2.2 连接 API** — `components/connection/connection-api.ts`
  - 封装 `/api/v1/server-connection` CRUD
  - 封装 `/api/v1/server-session/connect`、`disconnect`
- [x] **2.3 连接 Store** — `components/connection/connection-store.ts`
  - 连接列表、选中连接、分组数据
  - CRUD 操作、30s 轮询刷新状态
- [x] **2.4 ConnectionList** — `components/connection/ConnectionList.tsx`
  - Sidebar 内容：搜索框 + 分组列表 + 底部按钮（新建 / 导入）
- [x] **2.5 ConnectionGroup** — `components/connection/ConnectionGroup.tsx`
  - 可折叠分组，显示分组名 + 连接数量
- [x] **2.6 ConnectionItem** — `components/connection/ConnectionItem.tsx`
  - 图标（Local / SSH）+ 名称 + Host + 状态指示点（绿/灰）
  - 点击连接：调用 connectSession，连接中状态（橙色脉冲），成功后刷新列表
- [x] **2.7 NewConnectionModal** — `components/connection/NewConnectionModal.tsx`
  - 基于 `@radix-ui/react-dialog` 封装，CSS Modules 样式
  - 新建 / 编辑 Modal：名称、Host、Port、用户名、认证方式（密码/私钥）、分组、备注
- [x] **2.8 ContextMenu** — `shared/components/ContextMenu.tsx`
  - 基于 `@radix-ui/react-context-menu` 封装，CSS Modules 样式
  - 通用右键菜单组件
  - 连接右键：连接、编辑、复制地址、打开 SFTP、导出、删除
- [x] **2.9 Quick Connect** — 集成在 `TopBar.tsx`
  - 输入 `user@host:port` 回车快速创建连接
- [x] **2.10 ConnectionsView** — `views/ConnectionsView.tsx`
  - `/connections` 路由页面，终端区域占位

---

## 第三步：终端集成

> xterm.js 嵌入终端区域，通过 WebSocket 实现实时终端交互。

**终端 Tab 模型**：一连接一终端。TerminalTabs 是连接 Tab（每个 Tab 对应不同连接），不是同一连接的多 shell。

- [x] **3.1 HTTP 客户端** — `shared/api/http-client.ts`
  - 统一封装：baseURL、错误拦截、`{ code, message, data }` 解析
- [x] **3.2 WebSocket 管理器** — `shared/api/ws-manager.ts`
  - 自动重连（指数退避，最多 5 次）、状态回调、消息收发
- [x] **3.3 终端类型定义** — `components/terminal/terminal-types.ts`
  - `TerminalSession`、`TerminalInput`、`TerminalOutput`、`TerminalError`
- [x] **3.4 终端 Store** — `components/terminal/terminal-store.ts`
  - Tab 列表、活跃 Tab、打开/关闭/切换
- [x] **3.5 Terminal 组件** — `components/terminal/Terminal.tsx`
  - xterm.js 封装 + FitAddon 自适应容器大小
  - WebSocket I/O：发送 `TerminalInput`/`TerminalResize`，接收 `TerminalOutput`/`TerminalError`
- [x] **3.6 TerminalTabs** — `components/terminal/TerminalTabs.tsx`
  - 多 Tab 切换、新建/关闭 Tab，每个 Tab 对应一个连接
- [ ] **3.7 FloatingAIButton** — `components/terminal/FloatingAIButton.tsx`
  - 选中文本时浮窗 "Send to Nocterm" 按钮
  - 通过 Event Bus `terminal:send-to-ai` 发送到 AI 输入框
- [ ] **3.8 Event Bus** — `shared/utils/event-bus.ts`
  - 发布/订阅机制，模块间解耦通信
  - 事件：`terminal:send-to-ai`、`connection:open-terminal`
- [x] **3.9 终端错误处理** — 集成在 `Terminal.tsx`
  - WebSocket 断连横幅 + 重连按钮
  - View 级别 Error Boundary 隔离
- [x] **3.10 依赖安装** — `package.json`
  - `@xterm/xterm`、`@xterm/addon-fit`、`@xterm/addon-web-links`

---

## 第四步：AI 对话面板

> 完成 AI 对话界面，后端实现 AI Agent 服务。采用持久会话模型。

- [x] **4.1 AI 类型定义** — `components/ai/ai-types.ts`
  - `AiMessage`、`AiSession`、`AiStreamChunk`、`ToolCall`、`ToolConfirmRequest`
- [x] **4.2 AI API** — `components/ai/ai-api.ts`
  - `POST /ai/chat`（SSE 流式响应）
  - `GET /ai/sessions`、`DELETE /ai/sessions/{sessionId}`
- [x] **4.3 AI Store** — `components/ai/ai-store.ts`
  - 会话列表、当前会话、消息列表、流式状态
- [x] **4.4 ChatMessages** — `components/ai/ChatMessages.tsx`
  - 消息列表：用户消息 + AI 消息
  - Markdown 渲染、代码高亮、打字指示器（三个跳动的点）
- [x] **4.5 ChatInput** — `components/ai/ChatInput.tsx`
  - 自动调整高度、Enter 发送、Shift+Enter 换行
- [ ] **4.6 ModelSelector** — `components/ai/ModelSelector.tsx`
  - 基于 `@radix-ui/react-dropdown-menu` 封装
  - 模型下拉选择（Claude Sonnet / Opus / GPT-4o / DeepSeek）
- [x] **4.7 SessionHistory** — `components/ai/SessionHistory.tsx`
  - 会话历史列表：搜索、切换、删除、新建
- [x] **4.8 工具调用确认** — `components/ai/ToolConfirmDialog.tsx`
  - 基于 `@radix-ui/react-dialog` 封装（复用 2.7 的 Modal 封装）
  - 写入/执行类工具弹出确认框，展示工具名、参数、目标服务器
- [ ] **4.9 AI 消息操作** — 集成在 `ChatMessages.tsx`
  - Apply Fix（应用修复）、Copy（复制代码块）按钮
- [ ] **4.10 流式渲染** — 集成在 `ChatMessages.tsx`
  - SSE 逐字渲染，thinking / text / tool_call / tool_result 分类型展示
- [ ] **4.11 Terminal→AI 通信** — 监听 Event Bus
  - `terminal:send-to-ai` 事件将终端选中文本填入 AI 输入框

---

## 第五步：SFTP 文件管理

> 双栏文件管理器，支持远程文件浏览和传输。

- [ ] **5.1 SFTP 类型定义** — `components/sftp/sftp-types.ts`
  - `SftpFile`、`SftpTransfer`、`TransferStatus`
- [ ] **5.2 SFTP API** — `components/sftp/sftp-api.ts`
  - `POST /sftp/list`、`POST /sftp/upload`、`GET /sftp/download`
  - `POST /sftp/mkdir`、`POST /sftp/delete`
- [ ] **5.3 SFTPView** — `views/SFTPView.tsx`
  - 双栏布局容器，独立选择连接（不跟终端 Tab 联动）
- [ ] **5.4 FileList** — `components/sftp/FileList.tsx`
  - 文件列表：列头（名称/大小/时间）+ 路径导航栏
- [ ] **5.5 FileRow** — `components/sftp/FileRow.tsx`
  - 单行文件项：图标 + 名称 + 大小 + 修改时间
  - 支持选择、双击进入目录
- [ ] **5.6 TransferProgress** — `components/sftp/TransferProgress.tsx`
  - 上传/下载进度条
- [ ] **5.7 SFTP 工具栏** — 集成在 `SFTPView.tsx`
  - 返回上级、刷新、上传、新建文件夹
- [ ] **5.8 分隔线拖拽** — 复用 `ResizeHandle`
  - 左右栏宽度可拖拽调整

---

## 第六步：服务器监控

> 卡片网格展示服务器资源状态。

- [ ] **6.1 Monitor 类型定义** — `components/monitor/monitor-types.ts`
  - `MonitorStats`（CPU / Memory / Disk / Network / Load / Uptime）
- [ ] **6.2 Monitor API** — `components/monitor/monitor-api.ts`
  - `POST /monitor/stats`（单台）、`POST /monitor/batch`（批量）
- [ ] **6.3 MonitorView** — `views/MonitorView.tsx`
  - 响应式卡片网格布局
  - 定时刷新（默认 30s，可配置）
- [ ] **6.4 ServerCard** — `components/monitor/ServerCard.tsx`
  - 服务器卡片：名称 + Host + 状态 + 资源条
- [ ] **6.5 StatBar** — `components/monitor/StatBar.tsx`
  - 资源条组件（CPU / Memory / Disk / Network）
  - 颜色分级：正常（绿）/ 警告（橙）/ 危险（红）

---

## 第七步：代码片段管理

> 代码片段的 CRUD 和快速插入。

- [ ] **7.1 Snippet 类型定义** — `components/snippets/snippet-types.ts`
  - `Snippet`、`SnippetGroup`
- [ ] **7.2 Snippet Store** — `components/snippets/snippet-store.ts`
  - CRUD + 分组管理，持久化到 localStorage
- [ ] **7.3 SnippetsView** — `views/SnippetsView.tsx`
  - 管理视图：左侧分组列表 + 右侧片段列表
- [ ] **7.4 SnippetsPanel** — `components/snippets/SnippetsPanel.tsx`
  - 浮动面板（终端右侧，`⌘S` 切换）
  - 分组 + 搜索 + 点击复制
- [ ] **7.5 SnippetModal** — `components/snippets/SnippetModal.tsx`
  - 基于 `@radix-ui/react-dialog` 封装（复用 2.7 的 Modal 封装）
  - 新建 / 编辑片段 Modal

---

## 横切关注点（贯穿各步）

| #   | 任务               | 文件                                                            | 说明                                         |
| --- | ------------------ | --------------------------------------------------------------- | -------------------------------------------- |
| A   | Shared 通用组件    | `shared/components/Modal.tsx`（Radix Dialog）、`EmptyState.tsx` | 基于 Radix UI 的通用 Modal 封装 + 空状态组件 |
| B   | useTheme 完善      | `shared/hooks/useTheme.ts`                                      | `data-theme` 属性切换，读取系统偏好          |
| C   | useResize          | `shared/hooks/useResize.ts`                                     | 拖拽调整大小通用逻辑                         |
| D   | format 工具        | `shared/utils/format.ts`                                        | 文件大小、时间、字节数格式化                 |
| E   | 全局类型           | `shared/types/index.ts`                                         | `ApiResponse<T>` 等通用接口类型              |
| F   | ErrorBoundary 分层 | 各 View 级别                                                    | 终端崩溃不影响 Sidebar / AI Panel            |

---

## 执行顺序

```
第一步 App Shell (1.1 ~ 1.13)
    ↓
第二步 连接管理 (2.1 ~ 2.10)
    ↓
第三步 终端集成 (3.1 ~ 3.10)
    ↓
第四步 AI 对话 (4.1 ~ 4.11)
    ↓
第五步 SFTP (5.1 ~ 5.8)
    ↓
第六步 监控 (6.1 ~ 6.5)
    ↓
第七步 片段 (7.1 ~ 7.5)
```

每步完成后可独立验证：

- **第一步结束** → 看到完整三栏布局，Activity Bar 可切换，Sidebar/AI Panel 可折叠
- **第二步结束** → 能增删改查连接，连接状态实时显示
- **第三步结束** → 能开终端，实时输入输出，多 Tab 切换
- **第四步结束** → 能跟 AI 对话，流式响应，工具调用确认
- **第五步结束** → 能浏览远程文件，上传下载
- **第六步结束** → 能看服务器资源卡片
- **第七步结束** → 能管理代码片段，快速插入

---

## 依赖清单

| 步骤   | npm 包                          | 用途                                                              |
| ------ | ------------------------------- | ----------------------------------------------------------------- |
| 第二步 | `@radix-ui/react-dialog`        | Modal 弹窗（NewConnectionModal、ToolConfirmDialog、SnippetModal） |
| 第二步 | `@radix-ui/react-context-menu`  | 右键菜单（ContextMenu）                                           |
| 第三步 | `@xterm/xterm`                  | 终端渲染引擎                                                      |
| 第三步 | `@xterm/addon-fit`              | 终端自适应容器大小                                                |
| 第三步 | `@xterm/addon-web-links`        | 终端可点击链接                                                    |
| 第四步 | `@radix-ui/react-dropdown-menu` | 下拉菜单（ModelSelector）                                         |
| 第四步 | `react-markdown`                | AI 消息 Markdown 渲染                                             |
| 第四步 | `react-syntax-highlighter`      | 代码块语法高亮                                                    |
| 第七步 | `uuid`                          | 片段 ID 生成                                                      |

**UI 组件策略**：CSS Modules（样式）+ Radix UI（行为/无障碍原语）。Radix 按需引入独立小包，不引入完整 UI 框架。

> 已有依赖：`react`、`react-router-dom`、`zustand`、`vite`

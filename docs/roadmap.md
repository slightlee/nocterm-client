# Nocterm 项目路线图

> 本文档记录项目当前状态、实现计划和里程碑。技术架构见 [architecture.md](architecture.md)。

## 当前状态

### 已完成

- [x] Tauri + React + TypeScript 项目骨架
- [x] 代码规范工具链（ESLint、Prettier、Stylelint、commitlint、husky）
- [x] 路由系统（Home、About、Settings）
- [x] 状态管理（Zustand + 持久化，主题切换）
- [x] Tauri IPC 封装（演示用，后续替换为 HTTP）
- [x] Java 后端 DDD 架构搭建
- [x] Java 后端 SSH 连接管理 + 终端会话（REST 调试链路，WebSocket 待实现）
- [x] UI 设计图（`ui/index.html`，浏览器打开预览）
- [x] 前后端架构对齐

### UI 设计图参考

设计图位于 `ui/index.html`，整体为 GitHub Dark + VS Code 风格的三栏布局：

```
┌─────────────────────────────────────────────────────────┐
│  Top Bar: Logo + Quick Connect + Toggle 按钮             │
├────┬──────┬──────────────────────────┬──────────────────┤
│    │      │  Connection Tabs         │                  │
│ A  │ Side │                          │   AI Panel       │
│ c  │ bar  │  Terminal / Monitor /    │   Chat + Model   │
│ t  │      │  Snippets                │   Selector       │
│ i  │ 连接  │                          │                  │
│ v  │ 列表  │                          │                  │
│ i  │      │                          │                  │
│ t  │      │                          │                  │
│ y  │      │                          │                  │
├────┴──────┴──────────────────────────┴──────────────────┤
│  Status Bar: 连接状态 + 编码 + 版本                       │
└─────────────────────────────────────────────────────────┘
```

## 实现步骤

### 第一步：App Shell（整体布局框架）

**目标**：将现有页面替换为设计图的三栏布局，建立整体 UI 骨架。

**前端任务：**

- [ ] `layouts/AppShell` — 整体布局容器（flex column, 100vh）
- [ ] `layouts/TopBar` — Logo + 应用名 + Quick Connect 输入框 + Toggle 按钮
- [ ] `layouts/ActivityBar` — 左侧图标导航（Connections / SFTP / Monitor / Snippets / Settings），选中态高亮
- [ ] `layouts/Sidebar` — 可折叠容器，宽度可拖拽调整（180~400px），内容根据 `useLocation()` 条件渲染
- [ ] `layouts/AIPanel` — 右侧可折叠面板，默认 400px，可拖拽 300~600px
- [ ] `layouts/StatusBar` — 底部状态信息（连接状态、编码、版本号）
- [ ] `shared/components/ErrorBoundary` — AppShell 级别兜底
- [ ] 键盘快捷键：`⌘B` 切换侧边栏、`⌘⇧A` 切换 AI 面板、`⌘1~5` 切换 Activity Bar 项
- [ ] 重写路由：`AppShell` 为 Layout，子路由对应各功能视图

**后端任务：**

- [ ] `ResponseResult.java` 字段 `info` 改为 `message`，全项目同步修改

**涉及组件**：`layouts/*`、`shared/components/ErrorBoundary`、`shared/hooks/useKeyboard`

---

### 第二步：连接管理

**目标**：完成连接配置的 CRUD，对接后端 API，实现连接状态同步。

**前端任务：**

- [ ] `components/connection/ConnectionList` — 侧边栏连接列表，分组显示（Local / Production / Staging 等）
- [ ] `components/connection/ConnectionItem` — 单个连接项，状态指示（绿点/灰点）
- [ ] `components/connection/ConnectionGroup` — 连接分组，可折叠
- [ ] `components/connection/NewConnectionModal` — 新建/编辑连接 Modal（名称、Host、Port、用户名、认证方式、分组、备注）
- [ ] `components/connection/connection-api.ts` — 对接后端 `/api/v1/server-connection` CRUD
- [ ] `components/connection/connection-store.ts` — 连接列表状态管理
- [ ] `shared/components/ContextMenu` — 连接右键菜单（连接、编辑、复制地址、打开 SFTP、导出、删除）
- [ ] 导入/导出连接配置（JSON 格式）
- [ ] Quick Connect：顶栏输入 `user@host:port` 回车快速连接
- [ ] 连接状态轮询：每 30s 调 `GET /list` 刷新状态，操作后立即刷新

**后端任务：**

- [ ] 确认现有接口满足前端需求（`/api/v1/server-connection` CRUD + `/api/v1/server-session/connect`）
- [ ] `server_connection` 表新增 `group_name`（VARCHAR）和 `remark`（VARCHAR）字段
- [ ] `ServerConnectionRespDTO` 同步新增 `groupName` 和 `remark`
- [ ] `ServerConnectionCreateReqDTO` / `ServerConnectionUpdateReqDTO` 同步新增字段
- [ ] 确认 `authType` 枚举值（1-密码，2-私钥）与前端表单对齐

---

### 第三步：终端集成

**目标**：xterm.js 嵌入终端区域，通过 WebSocket 实现实时终端交互。

**终端 Tab 模型**：一连接一终端。TerminalTabs 是连接 Tab（每个 Tab 对应不同连接），不是同一连接的多 shell。

**前端任务：**

- [ ] `components/terminal/Terminal` — xterm.js 封装，使用 `xterm-addon-fit` 自适应容器大小
- [ ] `components/terminal/TerminalTabs` — 多 Tab 切换、新建/关闭 Tab（每个 Tab 对应一个连接）
- [ ] `components/terminal/terminal-store.ts` — 终端会话状态管理
- [ ] `shared/api/http-client.ts` — 统一 HTTP 客户端（baseURL、错误处理、`{ code, message, data }` 解析）
- [ ] `shared/api/ws-manager.ts` — WebSocket 连接管理器（自动重连、指数退避、最多 5 次）
- [ ] WebSocket 交互流程：`POST /terminal/open` 获取 terminalId → 建立 `ws://host:port/ws/terminal?terminalId=xxx` → 客户端发 `TerminalInput`/`TerminalResize` → 服务端推 `TerminalOutput`/`TerminalError` → 断开 → `POST /terminal/close`
- [ ] `components/terminal/FloatingAIButton` — 选中文本浮窗 "Send to Nocterm" 按钮，通过 Event Bus `terminal:send-to-ai` 通信
- [ ] 错误横幅：WebSocket 断连时显示重连按钮
- [ ] View 级别 Error Boundary：终端崩溃不影响其他区域

**后端任务：**

- [ ] `pom.xml` 加 `spring-boot-starter-websocket`
- [ ] 新增 `TerminalWebSocketHandler`，复用 `JschTerminalAdapter`
- [ ] 处理客户端 `TerminalInput` 消息 → 调 `terminalPort.write()`
- [ ] 处理客户端 `TerminalResize` 消息 → 调 `channel.setPtySize(cols, rows)`
- [ ] `TerminalSession.readLoop()` 从写 buffer 改为推 WebSocket `TerminalOutput` 消息
- [ ] SSH 断连/异常时推送 `TerminalError` 消息
- [ ] WebSocket 连接关闭时清理终端会话资源
- [ ] 保留 REST `POST /terminal/read` 和 `POST /terminal/write` 作为调试/降级接口

**依赖**：`xterm.js`、`xterm-addon-fit`

---

### 第四步：AI 对话面板

**目标**：完成 AI 对话界面，后端实现 AI Agent 服务。采用持久会话模型。

**前置条件**：AI 工具执行安全模型已定义（详见 [architecture.md §6.4](architecture.md#64-ai-agent-服务)）。

**前端任务：**

- [ ] `components/ai/ChatMessages` — 聊天消息列表，用户消息 + AI 消息（Markdown 渲染、代码高亮）
- [ ] `components/ai/ChatInput` — 输入框，自动调整高度、Enter 发送、Shift+Enter 换行
- [ ] `components/ai/ModelSelector` — 模型选择器（Claude Sonnet / Opus / GPT-4o / DeepSeek）
- [ ] `components/ai/SessionHistory` — 会话历史列表（搜索、切换、删除、新建）
- [ ] `components/ai/ai-store.ts` — AI 对话状态管理
- [ ] `components/ai/ai-api.ts` — 对接后端 `/api/v1/ai/chat`（流式响应）
- [ ] AI 消息操作按钮：Apply Fix（应用修复）、Copy（复制代码块）
- [ ] 打字指示器（三个跳动的点）
- [ ] 流式响应逐字渲染
- [ ] 工具调用确认框：写入/执行类工具弹出确认，展示工具名、参数、目标服务器
- [ ] 监听 Event Bus `terminal:send-to-ai` 事件，将终端选中文本填入输入框

**后端任务：**

- [ ] pom.xml 加 `spring-ai-starter` 依赖
- [ ] 新增 `AiAgentService`：实现 ReAct 循环（推理 → 选工具 → 执行 → 观察 → 返回）
- [ ] 新增 `AiController`：`POST /ai/chat`（流式响应）、`GET /ai/sessions`、`DELETE /ai/sessions/{sessionId}`
- [ ] 实现流式响应：通过 WebSocket 或 SSE 推送 `AiChatStreamChunk`（thinking/text/tool_call/tool_result/error/done）
- [ ] 实现工具集（6 个）：权限分层（只读/需确认），工具执行通过 SSH 连接下发
- [ ] 实现安全模型：危险命令拦截、用户确认机制、会话审计（工具调用记录持久化）、敏感输出脱敏
- [ ] 实现上下文管理：窗口大小可配置，超限截断早期消息（保留摘要）
- [ ] 实现会话持久化：会话列表、消息历史存 MySQL

**接口契约**：详见 [architecture.md §7.2](architecture.md#72-rest-api-清单) AI 对话部分

---

### 第五步：SFTP 文件管理

**目标**：双栏文件管理器，支持远程文件浏览和传输。

**前端任务：**

- [ ] `views/SFTPView` — 双栏布局容器
- [ ] `components/sftp/FileList` — 文件列表（名称/大小/修改时间），路径导航栏
- [ ] `components/sftp/FileRow` — 单行文件项，支持选择、双击进入目录
- [ ] `components/sftp/TransferProgress` — 上传/下载进度条
- [ ] 工具栏：返回上级、刷新、上传、新建文件夹
- [ ] 分隔线可拖拽调整左右栏宽度
- [ ] 独立选择连接，不跟终端 Tab 联动

**后端任务：**

- [ ] 新增 `SftpService`：封装 JSch `ChannelSftp` 操作
- [ ] 新增 `SftpController`：`POST /sftp/list`、`POST /sftp/upload`、`GET /sftp/download`、`POST /sftp/mkdir`、`POST /sftp/delete`
- [ ] 实现文件列表：`ls` 返回 `SftpFileDTO[]`（名称、类型、大小、权限、修改时间）
- [ ] 实现文件上传：multipart/form-data 接收，通过 `ChannelSftp.put()` 写入远程
- [ ] 实现文件下载：`ChannelSftp.get()` 读取远程文件，返回 `application/octet-stream`
- [ ] 实现目录操作：`mkdir`、`rm`（支持递归删除）
- [ ] 大文件传输进度：通过 WebSocket 推送传输百分比

**接口契约**：详见 [architecture.md §7.2](architecture.md#72-rest-api-清单) SFTP 部分

---

### 第六步：服务器监控

**目标**：卡片网格展示服务器资源状态。

**前端任务：**

- [ ] `views/MonitorView` — 响应式卡片网格布局
- [ ] `components/monitor/ServerCard` — 服务器卡片（名称 + Host + 状态）
- [ ] `components/monitor/StatBar` — 资源条（CPU / Memory / Disk / Network，带颜色：正常/警告/危险）
- [ ] 底部信息：Uptime、Load
- [ ] 定时刷新：前端定期调 `POST /monitor/batch` 刷新所有服务器数据，刷新间隔可配置（默认 30s）

**后端任务：**

- [ ] 新增 `MonitorService`：通过 SSH 连接执行命令采集服务器数据
- [ ] 采集命令：`top -bn1`（CPU）、`free -m`（内存）、`df -h`（磁盘）、`/proc/net/dev`（网络）、`uptime`（负载）
- [ ] 新增 `MonitorController`：`POST /monitor/stats`、`POST /monitor/batch`
- [ ] 解析命令输出为 `MonitorStatsRespDTO`（CPU usage、内存 used/total、磁盘 used/total、网络 rx/tx、uptime、load）
- [ ] 支持批量查询：一次请求获取多台服务器数据

**接口契约**：详见 [architecture.md §7.2](architecture.md#72-rest-api-清单) 服务器监控部分

---

### 第七步：代码片段管理

**目标**：代码片段的 CRUD 和快速插入。

**前端任务：**

- [ ] `components/snippets/SnippetsPanel` — 浮动面板（终端右侧，`⌘S` 切换），分组 + 搜索 + 点击复制
- [ ] `views/SnippetsView` — 管理视图，左侧分组列表 + 右侧片段列表
- [ ] `components/snippets/SnippetModal` — 新建/编辑片段 Modal
- [ ] `components/snippets/snippet-store.ts` — 状态管理，持久化到 localStorage
- [ ] CRUD：新建/编辑/删除片段、新建/编辑/删除分组
- [ ] 右键菜单：编辑、复制命令、删除

**后端任务：** 无（当前 localStorage 存储）

---

## 后期规划

- [ ] 用户登录/注册（JWT 认证）
- [ ] 连接配置云端同步（用户体系 + 后端存储）
- [ ] Snippets 迁移到后端存储
- [ ] 应用级 WebSocket（连接状态实时推送）
- [ ] Redis 引入（集群部署 / 会话持久化）
- [ ] Web 浏览器端（复用 React 前端）
- [ ] 团队协作（共享连接）
- [ ] 系统托盘、全局快捷键

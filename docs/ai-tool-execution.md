# AI 工具执行技术方案

> 版本：2.0.0 | 更新日期：2026-06-10
>
> 本文档定义 AI Agent 工具执行的完整链路：从前端发起请求，到 AI 决策、用户确认、后端执行、结果回传。
> 基于 [architecture.md](architecture.md) 中的 AI Agent 服务设计。

---

## 目录

1. [概述](#1-概述)
2. [架构流程](#2-架构流程)
3. [技术决策](#3-技术决策)
4. [接口定义](#4-接口定义)
5. [后端状态机](#5-后端状态机)
6. [权限模型](#6-权限模型)
7. [前端改动](#7-前端改动)
8. [后端改动](#8-后端改动)
9. [错误处理](#9-错误处理)

---

## 1. 概述

### 1.1 问题背景

当前 AI Agent 执行工具（如 `execute_command`、`read_file`）时，后端直接通过 SSH API 执行，存在以下问题：

1. **绕过用户确认** — 写入/执行类工具未经用户许可直接执行
2. **终端无感知** — 命令通过独立 API 通道执行，终端看不到执行过程
3. **前后端耦合** — 工具执行完全在后端，前端无法控制执行时机

### 1.2 设计目标

| 目标     | 说明                                      |
| -------- | ----------------------------------------- |
| 用户可控 | 所有写入/执行类工具必须经用户确认后才执行 |
| 终端可见 | 命令执行后，终端能展示命令和输出          |
| AI 汇总  | AI 面板展示工具执行结果的结构化摘要       |
| 最小改动 | 基于现有 SSE 通道，不新增 WebSocket 连接  |

### 1.3 术语

| 术语        | 说明                                           |
| ----------- | ---------------------------------------------- |
| tool_call   | AI 模型决定调用某个工具（包含工具名、参数）    |
| tool_result | 工具执行后的输出结果                           |
| tool_action | 前端返回的用户操作（approve / reject）         |
| ReAct       | AI Agent 的推理-执行循环（Reasoning + Acting） |

---

## 2. 架构流程

### 2.1 整体架构

```
┌─────────────────────────────────────────────────────────────────┐
│                        前端 (React)                              │
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────────┐  │
│  │   AI Panel   │    │   Terminal   │    │  Tool State      │  │
│  │  (对话/确认)  │    │  (命令展示)   │    │  Store           │  │
│  └──────┬───────┘    └──────────────┘    └──────────────────┘  │
│         │                                                       │
│         │ SSE (chat stream)          POST /ai/tool-actions      │
│         │ tool_call / text / done    (approve / reject)         │
└─────────┼───────────────────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────────────────────────────┐
│                        后端 (Java)                               │
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────────┐  │
│  │  AI Agent    │    │  Terminal    │    │  Pending Tool    │  │
│  │  (ReAct)     │◄──►│  Manager     │    │  Store           │  │
│  └──────┬───────┘    └──────────────┘    └──────────────────┘  │
│         │                                                       │
│         │ SSH                                                   │
└─────────┼───────────────────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────────────────────────────┐
│                      远程服务器 (SSH)                             │
└─────────────────────────────────────────────────────────────────┘
```

**通信通道：**

| 通道                      | 方向        | 用途                                  |
| ------------------------- | ----------- | ------------------------------------- |
| SSE (`/ai/chat`)          | 后端 → 前端 | AI 流式回复 + tool_call + tool_result |
| HTTP (`/ai/tool-actions`) | 前端 → 后端 | 用户审批结果                          |
| Terminal WS               | 后端 → 前端 | 终端展示命令和输出                    |

### 2.2 时序图

```
用户                前端 AI Panel         后端 AI Agent           远程服务器
 │                      │                      │                      │
 │  发送问题             │                      │                      │
 │  "看看内存使用"       │                      │                      │
 │─────────────────────►│                      │                      │
 │                      │  POST /ai/chat       │                      │
 │                      │─────────────────────►│                      │
 │                      │                      │  ReAct 推理           │
 │                      │                      │  决定调用 free -h     │
 │                      │                      │                      │
 │                      │  SSE: tool_call      │                      │
 │                      │  { toolCallId,       │  暂停 ReAct，         │
 │                      │    name, args,       │  存入 Pending Store   │
 │                      │    riskLevel }       │                      │
 │                      │◄─────────────────────│                      │
 │                      │                      │                      │
 │  内联确认框           │                      │                      │
 │◄─────────────────────│                      │                      │
 │                      │                      │                      │
 │  点击 "Allow"         │                      │                      │
 │─────────────────────►│                      │                      │
 │                      │  POST /ai/tool-actions                      │
 │                      │  { sessionId,        │                      │
 │                      │    toolCallId,       │                      │
 │                      │    action: "approve" }                      │
 │                      │─────────────────────►│                      │
 │                      │                      │                      │
 │                      │                      │  从 Pending Store     │
 │                      │                      │  恢复 ReAct           │
 │                      │                      │                      │
 │                      │                      │  SSH 执行 free -h     │
 │                      │                      │─────────────────────►│
 │                      │                      │                      │
 │                      │                      │  执行结果             │
 │                      │                      │◄─────────────────────│
 │                      │                      │                      │
 │                      │  SSE: tool_result    │  同时注入终端展示消息  │
 │                      │  { toolCallId,       │──────────────────┐   │
 │                      │    status, output }  │                  │   │
 │                      │◄─────────────────────│  Terminal WS     │   │
 │                      │                      │  展示命令+输出   │   │
 │  更新工具块状态       │                      │◄─────────────────┘   │
 │◄─────────────────────│                      │                      │
 │                      │                      │                      │
 │                      │                      │  继续 ReAct           │
 │                      │                      │  分析结果             │
 │                      │                      │                      │
 │                      │  SSE: text chunk     │                      │
 │                      │  "内存使用 8.2Gi..."  │                      │
 │                      │◄─────────────────────│                      │
 │  显示 AI 回复         │                      │                      │
 │◄─────────────────────│                      │                      │
```

### 2.3 执行路径对比

```
改造前（当前）:
  AI → 后端直接 SSH 执行 → 结果返回 AI 面板
  ❌ 用户无感知，终端不可见

改造后:
  AI → SSE tool_call → 前端确认 → POST approve → 后端执行 → SSE tool_result + 终端展示
  ✅ 用户确认，终端可见，AI 汇总
```

---

## 3. 技术决策

| #   | 决策         | 结论                                        | 理由                                                    |
| --- | ------------ | ------------------------------------------- | ------------------------------------------------------- |
| 1   | AI 通信方式  | 复用现有 SSE + 新增 `POST /ai/tool-actions` | SSE 已有 tool_call/tool_result 类型，无需新增 WebSocket |
| 2   | 命令执行位置 | 后端 SSH 执行                               | 后端已有 SSH 能力，前端不参与执行                       |
| 3   | 终端展示     | 后端执行后通过 Terminal WS 注入展示消息     | 终端只做展示，不承担执行职责                            |
| 4   | 权限存储     | 不持久化工具授权                            | 第一阶段不提供长期授权，前端只保存当前 UI 状态          |
| 5   | 后端执行模型 | 暂停-等待-恢复（pending tool call 状态机）  | 需确认工具由用户决定是否继续执行                        |
| 6   | 前端职责     | 只返回 approve/reject，不参与执行和结果捕获 | 前后端职责清晰                                          |

---

## 4. 接口定义

### 4.1 SSE 流（已有，扩展）

`POST /api/v1/ai/chat` 返回的 SSE 流中，已有以下 chunk 类型：

```typescript
// 已有类型
type AiStreamChunkType = 'thinking' | 'text' | 'tool_call' | 'tool_result' | 'error' | 'done';
```

**扩展 tool_call 字段：**

```typescript
// 后端 → 前端（SSE）
interface AiToolCallChunk {
  type: 'tool_call';
  sessionId: string;
  toolCallId: string; // 新增：工具调用唯一 ID
  toolName: string; // 工具名，如 "execute_command"
  content: string; // 工具参数（JSON 字符串）
  riskLevel: 'low' | 'medium' | 'high'; // 新增：风险等级
  requiresApproval: boolean; // 新增：是否需要用户确认
  description: string; // 新增：人类可读描述
}
```

**扩展 tool_result 字段：**

```typescript
// 后端 → 前端（SSE）
interface AiToolResultChunk {
  type: 'tool_result';
  sessionId: string;
  toolCallId: string; // 对应的 tool_call ID
  status: 'success' | 'error' | 'rejected' | 'blocked' | 'expired';
  toolResult: string; // 执行输出或拒绝/拦截/超时说明
  error?: string; // 错误信息（status=error 时）
}
```

**后端 DTO 变更：**

当前 `AiChatStreamChunk` 需要扩展字段：`toolCallId`、`riskLevel`、`requiresApproval`、`description`、`status`、`error`。旧字段 `content/toolName/toolResult` 保持兼容。

### 4.2 工具审批接口（新增）

```
POST /api/v1/ai/tool-actions
Content-Type: application/json
```

**请求：**

```typescript
interface ToolActionRequest {
  sessionId: string; // AI 会话 ID
  toolCallId: string; // 工具调用 ID
  action: 'approve' | 'reject';
}
```

**响应：**

```typescript
interface ResponseResult<void> {
  code: string;                 // "000000" 表示成功
  message: string;
  data: null;
}
```

**行为：**

- `approve` — 后端从 Pending Store 原子取出 tool call，执行工具，通过同一条 SSE 推送 `tool_result`，并把结果作为 observation 继续 ReAct，直到推送后续 `text/done`
- `reject` — 后端通过同一条 SSE 推送 `tool_result(status=rejected)`，并把拒绝结果作为 observation 继续 ReAct

### 4.3 前端请求上下文（扩展）

```typescript
// 已有，扩展 terminalId
interface AiContext {
  connectionId?: string; // 已有：连接 ID
  terminalId?: string; // 新增：终端 ID（用于终端展示）
  terminalOutput?: string; // 已有：终端选中文本
}
```

---

## 5. 后端状态机

### 5.1 Pending Tool Call 存储

后端需要维护一个内存存储，记录等待用户审批的工具调用：

```
PendingToolStore:
  Map<toolCallId, PendingToolCall>

PendingToolCall:
  - toolCallId: string
  - sessionId: string
  - toolName: string
  - arguments: string
  - riskLevel: RiskLevel
  - connectionId: string        // 关联的服务器连接
  - terminalId?: string         // 关联的终端（用于展示）
  - model: string                // 当前模型标识，用于恢复 ReAct
  - messages: ChatMessage[]      // 当前 prompt 上下文，用于追加 observation 后继续推理
  - toolIteration: number        // 当前工具调用轮次
  - streamContext: object        // 当前 SSE sink/callback/cancel handle 等运行时上下文（内存态，不持久化）
  - createdAt: timestamp
  - expiresAt: timestamp
  - status: 'pending' | 'approved' | 'rejected' | 'expired'
```

### 5.2 状态流转

```
                    ┌──────────┐
                    │ pending  │  后端发送 tool_call 后创建
                    └────┬─────┘
                         │
              ┌──────────┼──────────┐
              ▼          ▼          ▼
        ┌──────────┐ ┌──────────┐ ┌──────────┐
        │ approved │ │ rejected │ │ expired  │
        └────┬─────┘ └────┬─────┘ └────┬─────┘
             │             │            │
             ▼             ▼            ▼
        执行工具       把拒绝作为    把超时作为
        推送结果       observation   observation
        继续 ReAct     继续 ReAct    继续 ReAct
```

### 5.3 关键边界处理

| 场景                | 处理                                                                           |
| ------------------- | ------------------------------------------------------------------------------ |
| 用户确认            | 原子取出 pending 记录，执行工具，推送 `tool_result(success/error)`，继续 ReAct |
| 用户拒绝            | 推送 `tool_result(rejected)`，构造 rejected observation，继续 ReAct            |
| 超时（默认 5 分钟） | 推送 `tool_result(expired)`，构造 timeout observation，继续 ReAct              |
| SSE 断开            | 第一阶段直接取消当前 ReAct，并清理该会话 pending 记录                          |
| 会话删除            | 清理该会话所有 pending 记录                                                    |
| 重复确认            | 幂等处理，已处理的 toolCallId 返回成功但不重复执行                             |
| 并发确认            | 同一会话同一时间只允许一个 pending tool call（ReAct 串行）                     |

pending 记录被 `approve/reject/expired` 消费后，应立即从 Pending Store 移除，避免重复执行；当前 ReAct 运行上下文由原 SSE 流继续持有，并在 `done/error/cancel/timeout` 后统一释放。`streamContext` 只能存在于内存中，不能持久化，也不能跨服务重启恢复。

### 5.4 SSE 生命周期约束

pending 期间，`/api/v1/ai/chat` 的 SSE 连接保持打开：

- 后端继续发送 SSE 心跳，避免浏览器或代理层 idle timeout。
- 前端确认后，后端在同一条 SSE 流继续推送 `tool_result`、后续 `text` 和 `done`。
- 第一阶段不实现 SSE 断线恢复；如果 SSE 断开，后端取消当前 ReAct 并清理 pending，前端提示本轮对话已中断。
- 前端可以按现有策略重新发起新的 `/api/v1/ai/chat` 请求，但不能恢复旧的 pending tool call 或旧 ReAct 流。
- 后续如需断线恢复，需要额外实现事件回放、pending 状态查询和幂等恢复接口。

### 5.5 ReAct 循环改造

```
当前:
  while (有下一步) {
    推理 → 选择工具 → 执行 → 观察 → 继续
  }

改造后:
  while (有下一步) {
    推理 → 选择工具

    if (requiresApproval == false) {
      // 自动执行
      发送 tool_call (SSE，仅展示 running，不等待前端动作)
      执行 → 观察 → 继续
    } else {
      // 需要确认
      发送 tool_call (SSE) → 存入 Pending Store → 暂停 ReAct
      等待 POST /ai/tool-actions
      if (approve) {
        执行 → 观察 → 继续
      } else {
        构造 rejected observation → 继续
      }
    }
  }
```

`requiresApproval` 必须由后端风险策略计算得出，前端不能根据工具名或风险等级自行决定是否执行工具。自动执行只适用于后端判定为无副作用且低风险的工具；写入、安装、远程命令执行等有副作用工具，即使风险等级为 `low`，也应进入用户确认流程。

---

## 6. 权限模型

### 6.1 工具权限分级

| 工具              | 默认行为 | 说明                                |
| ----------------- | -------- | ----------------------------------- |
| `read_file`       | 自动执行 | 只读，无副作用                      |
| `search_logs`     | 自动执行 | 只读，无副作用                      |
| `check_service`   | 自动执行 | 只读，无副作用                      |
| `execute_command` | 需确认   | 可能有副作用，低危/中危均需用户确认 |
| `write_file`      | 需确认   | 写入操作                            |
| `install_package` | 需确认   | 系统变更                            |

### 6.2 高危命令拦截

风险分级和拦截必须由后端执行，前端只能展示后端返回的风险结果，不能作为安全边界。

`execute_command` 对命令做风险分级，高危命令**直接拒绝**，不进入确认流程：

| 级别     | 命令模式                                                | 处理       |
| -------- | ------------------------------------------------------- | ---------- |
| **高危** | `rm -rf /`, `chmod 777`, `mkfs`, `dd`, `:(){ :\|:& };:` | 直接拒绝   |
| **中危** | `rm`, `kill`, `systemctl stop`, `reboot`, `shutdown`    | 需用户确认 |
| **低危** | `free`, `df`, `cat`, `grep`, `ls`, `docker ps`          | 需用户确认 |

### 6.3 用户操作

| 操作       | 行为                          | 存储   |
| ---------- | ----------------------------- | ------ |
| **Allow**  | 本次允许这一次，下次仍需确认  | 不存储 |
| **Reject** | 不执行，AI 收到 rejected 状态 | 不存储 |

**说明：**

- 不提供 "Allow Always" 泛化授权，因为同一基础命令名（如 `cat`）的参数不同，风险差异大
- 只读工具自动执行，不需要用户操作
- 所有写入/执行类工具每次都确认，确保用户完全可控

### 6.4 前端工具调用处理流程

```
收到 tool_call (SSE)
    ↓
检查 requiresApproval:
  false → 仅展示 running 状态，等待后端继续推送 tool_result
  true  → 继续检查
    ↓
检查 riskLevel:
  high → 不展示确认按钮，等待或展示后端返回的 blocked tool_result
  medium / low → 显示内联确认框
    ↓
用户操作:
  Allow → POST /ai/tool-actions { action: "approve" }
  Reject → POST /ai/tool-actions { action: "reject" }
```

前端职责只包括展示工具调用状态和回传用户操作。工具是否自动执行、是否需要确认、是否直接拦截，都由后端决定。前端不能绕过 `/api/v1/ai/tool-actions` 直接调用 SSH、Terminal 或工具执行接口。

---

## 7. 前端改动

### 7.1 新增文件

| 文件                                     | 说明                                            |
| ---------------------------------------- | ----------------------------------------------- |
| `components/ai/ToolCallBlock.tsx`        | 内联工具确认组件（替代 ToolConfirmDialog 弹窗） |
| `components/ai/ToolCallBlock.module.css` | 工具块样式                                      |

### 7.2 修改文件

| 文件                             | 改动                                                    |
| -------------------------------- | ------------------------------------------------------- |
| `components/ai/ai-api.ts`        | 新增 `postToolAction()` 函数                            |
| `components/ai/ai-types.ts`      | 扩展 tool_call/tool_result 类型，新增 ToolActionRequest |
| `components/ai/useAiChat.ts`     | 处理 tool_call 确认流程，调用 postToolAction            |
| `components/ai/ChatMessages.tsx` | 使用 ToolCallBlock 替代原有工具展示                     |
| `components/ai/ai-store.ts`      | 如已有 permissions 字段，第一阶段不再用于工具授权判断   |

### 7.3 ToolCallBlock 交互设计

```
状态 1: 等待确认（pending + requiresApproval）
┌─────────────────────────────────────┐
│ 🔧 execute_command                  │
│   free -h                           │
│   [Allow]  [Reject]                 │
└─────────────────────────────────────┘

状态 2: 执行中（approved）
┌─────────────────────────────────────┐
│ 🔧 execute_command       ⏳ running │
│   free -h                           │
└─────────────────────────────────────┘

状态 3: 完成（success）
┌─────────────────────────────────────┐
│ 🔧 execute_command       ✅ success │
│   (结果展示在终端，AI 面板只显示状态) │
└─────────────────────────────────────┘

状态 4: 高危命令拦截
┌─────────────────────────────────────┐
│ 🔧 execute_command       ❌ blocked │
│   rm -rf /                          │
│   命令被安全策略拒绝                  │
└─────────────────────────────────────┘

状态 5: 用户拒绝 / 超时 / 执行失败
┌─────────────────────────────────────┐
│ 🔧 execute_command       rejected   │
│   用户已拒绝执行                      │
└─────────────────────────────────────┘
```

`ToolCallBlock` 至少需要覆盖 `pending`、`running`、`success`、`error`、`rejected`、`blocked`、`expired` 状态。`rejected/blocked/expired/error` 都是终态，不再显示确认按钮。

### 7.4 终端展示

命令执行后，后端通过 Terminal WS 推送展示内容到终端。该内容只是展示 AI 执行记录，不写入用户当前交互式 shell，也不通过 `writeTerminal` 发送真实输入：

```
[AI] $ free -h
              total        used        free      shared  buff/cache   available
Mem:           15Gi       8.2Gi       1.1Gi       256Mi       5.7Gi       6.3Gi
Swap:         2.0Gi          0B       2.0Gi
```

前端无需额外处理，终端组件自动渲染 Terminal WS 推送的内容。展示消息必须带 `[AI]` 前缀，和用户真实终端输入输出区分。

---

## 8. 后端改动

### 8.1 模块

| 模块                     | 改动                                                |
| ------------------------ | --------------------------------------------------- |
| `nocterm-server-adapter` | 新增 `ToolActionController`（HTTP 接口）            |
| `nocterm-server-adapter` | 扩展 `SseStreamAdapter`（tool_call 带新字段）       |
| `nocterm-server-adapter` | 扩展 `TerminalWebSocketHandler`（支持注入展示消息） |
| `nocterm-server-app`     | AI Agent ReAct 循环改造（暂停-等待-恢复）           |
| `nocterm-server-app`     | 新增 `PendingToolStore`（内存存储）                 |
| `nocterm-server-app`     | 新增 `PendingToolCall`、`ToolAction` 运行态模型     |

### 8.2 新增接口

```java
// ToolActionController.java
@RestController
@RequestMapping("/api/v1/ai")
public class ToolActionController {

    @PostMapping("/tool-actions")
    public ResponseResult<Void> handleToolAction(@RequestBody ToolActionRequest request) {
        // 1. 从 Pending Store 取出 tool call
        // 2. approve: 执行工具，结果通过 SSE 推送
        // 3. reject: 构造 rejected 结果，喂给模型
        // 4. 删除 Pending 记录
    }
}
```

实现要求：

- `approve/reject` 必须通过 `toolCallId` 原子消费 pending 记录，避免重复执行。
- `approve` 后由后端执行工具，并把结果作为 observation 追加到保存的 ReAct 上下文中继续推理。
- `reject/expired/blocked` 不执行工具，但也要构造 observation 继续推理，让 AI 能向用户解释。
- Pending Store 第一阶段可用内存实现，服务重启后 pending 全部失效。

### 8.3 终端展示注入

```java
// 后端执行完工具后，同时推送到终端展示
void pushToTerminal(String terminalId, String command, String output) {
    // 仅向 Terminal WS 注入展示消息，不调用 writeTerminal
    // 格式: [AI] $ {command}\n{output}
    terminalWebSocketHandler.injectOutput(terminalId, formatAiOutput(command, output));
}
```

需要扩展 `TerminalWebSocketHandler`，支持向指定 terminalId 注入展示消息（非用户输入，标记为 AI 执行）。如果请求上下文没有 terminalId，则跳过终端展示，只在 AI 面板展示工具状态。

实现时需要维护 `terminalId -> WebSocketSession` 的反向映射；如果允许同一 terminalId 被多个客户端打开，则使用 `terminalId -> Set<WebSocketSession>` 并向所有活跃连接广播。连接关闭时必须清理映射，避免向失效 WebSocket 发送消息。

---

## 9. 错误处理

### 9.1 异常场景

| 场景                     | 处理                                                                   |
| ------------------------ | ---------------------------------------------------------------------- |
| 命令执行超时（默认 30s） | 后端返回 error tool_result，AI 告知用户超时                            |
| 命令执行失败             | 返回 error tool_result + stderr，AI 分析错误并回复                     |
| 用户长时间未确认         | 当前会话阻塞在 waiting_approval，其他会话不受影响                      |
| SSE 断连                 | 第一阶段取消当前 ReAct 并清理 pending，前端提示重试                    |
| 用户关闭页面             | 优先按 SSE 断连清理；如果断连未被及时感知，则由 5 分钟确认超时兜底清理 |
| 高危命令                 | 后端直接拒绝并返回 blocked tool_result，前端只展示结果                 |

### 9.2 超时配置

| 项目         | 默认值             | 说明                                   |
| ------------ | ------------------ | -------------------------------------- |
| 命令执行超时 | 30s                | 可按工具配置                           |
| 用户确认超时 | 5min               | 超时后自动标记 expired                 |
| SSE 重连     | 第一阶段不恢复旧流 | 可发起新请求，但不恢复旧 pending/ReAct |

### 9.3 阻塞说明

- **当前会话**：ReAct 循环阻塞在 pending tool call，等待用户操作
- **其他会话**：不受影响，各自独立的 ReAct 循环
- **用户操作**：可以在等待期间切换到其他会话或做其他事

---

## 附录：完整消息流示例

```
用户: "检查 Docker 是否运行"

=== SSE 流 ===
→ POST /ai/chat { message: "检查 Docker 是否运行", context: { connectionId: "xxx", terminalId: "yyy" } }

← SSE: thinking { content: "我需要检查 Docker 服务状态..." }

← SSE: tool_call {
  sessionId: "s1",
  toolCallId: "tc-1",
  toolName: "execute_command",
  content: "{\"command\":\"systemctl is-active docker\"}",
  riskLevel: "low",
  requiresApproval: true,
  description: "检查 Docker 服务状态"
}

=== 用户确认 ===
→ POST /ai/tool-actions { sessionId: "s1", toolCallId: "tc-1", action: "approve" }

=== 后端执行 ===
SSH 执行: systemctl is-active docker
结果: "active"
注入 Terminal WS 展示消息: [AI] $ systemctl is-active docker\nactive

=== SSE 继续 ===
← SSE: tool_result { sessionId: "s1", toolCallId: "tc-1", status: "success", toolResult: "active" }

← SSE: text { content: "Docker 服务正在运行。" }

← SSE: tool_call {
  sessionId: "s1",
  toolCallId: "tc-2",
  toolName: "execute_command",
  content: "{\"command\":\"docker ps --format '{{.Names}}'\"}",
  riskLevel: "low",
  requiresApproval: true,
  description: "查看运行中的容器"
}

=== 用户确认 ===
→ POST /ai/tool-actions { sessionId: "s1", toolCallId: "tc-2", action: "approve" }

=== 后端执行 ===
SSH 执行: docker ps --format '{{.Names}}'
结果: "nginx\nmysql\nredis"
注入 Terminal WS 展示消息: [AI] $ docker ps --format '{{.Names}}'\nnginx\nmysql\nredis

=== SSE 继续 ===
← SSE: tool_result { sessionId: "s1", toolCallId: "tc-2", status: "success", toolResult: "nginx\nmysql\nredis" }

← SSE: text { content: "当前有 3 个容器在运行：nginx、mysql、redis。" }

← SSE: done { sessionId: "s1" }
```

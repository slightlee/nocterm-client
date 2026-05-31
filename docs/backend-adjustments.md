# Nocterm 后端调整清单

> 来源：基于 `architecture.md` 与 `roadmap.md` 对照当前 `nocterm-server` 代码整理。
> 更新日期：2026-05-31

## 优先级 P0：前后端契约对齐

1. 统一 API 响应字段
   - 当前：`ResponseResult` 返回 `info`
   - 目标：统一返回 `{ code, message, data }`
   - 涉及：`ResponseResult`、异常处理、前端 HTTP 客户端解析

2. 补齐连接配置字段
   - 表字段：`server_connection.group_name`、`server_connection.remark`
   - 请求 DTO：`ServerConnectionCreateReqDTO`、`ServerConnectionUpdateReqDTO`
   - 响应 DTO：`ServerConnectionRespDTO`
   - 持久化对象与转换器同步补齐字段

3. 确认认证类型枚举
   - 当前后端已是 `1-密码，2-私钥`
   - 前端表单按该枚举值对齐即可

## 优先级 P1：终端主链路

1. 引入 WebSocket
   - `pom.xml` 增加 `spring-boot-starter-websocket`
   - 新增 WebSocket 配置
   - 新增 `/ws/terminal?terminalId={terminalId}` 端点

2. 新增终端 WebSocket Handler
   - 客户端消息：`TerminalInput`、`TerminalResize`
   - 服务端消息：`TerminalOutput`、`TerminalError`
   - WebSocket 关闭时清理绑定关系

3. 改造终端输出模型
   - 当前 `readLoop()` 写入 `TerminalOutputBuffer`
   - 目标主链路直接推送 WebSocket `TerminalOutput`
   - REST `write/read` 保留为调试和降级接口

4. 支持终端 resize
   - `ITerminalPort` 增加 resize 能力
   - `JschTerminalAdapter` 调用 `ChannelShell#setPtySize(cols, rows, width, height)`

## 优先级 P2：AI Agent

1. 增加 AI 接口
   - `POST /api/v1/ai/chat`
   - `GET /api/v1/ai/sessions`
   - `DELETE /api/v1/ai/sessions/{sessionId}`

2. 实现流式响应
   - SSE 或 WebSocket 二选一，先保持简单可用
   - 消息类型：`thinking`、`text`、`tool_call`、`tool_result`、`error`、`done`

3. 补齐 AI 数据模型
   - `ai_session`
   - `ai_message`
   - `ai_tool_call`

4. 实现工具执行安全模型
   - 只读工具可直接执行
   - 写入/执行类工具必须用户确认
   - 高危命令直接拒绝
   - 工具调用落库审计
   - 敏感输出脱敏

## 优先级 P3：SFTP 文件管理

1. 新增 SFTP 服务与接口
   - `POST /api/v1/sftp/list`
   - `POST /api/v1/sftp/upload`
   - `GET /api/v1/sftp/download`
   - `POST /api/v1/sftp/mkdir`
   - `POST /api/v1/sftp/delete`

2. 最小闭环
   - 目录列表
   - 文件上传
   - 文件下载
   - 创建目录
   - 删除文件/目录

3. 后置能力
   - 大文件传输进度 WebSocket
   - 断点续传
   - chmod、rename

## 优先级 P4：服务器监控

1. 新增监控服务与接口
   - `POST /api/v1/monitor/stats`
   - `POST /api/v1/monitor/batch`

2. 采集指标
   - CPU：`top -bn1`
   - 内存：`free -m`
   - 磁盘：`df -h`
   - 网络：`/proc/net/dev`
   - 负载：`uptime`

3. 响应 DTO
   - `MonitorStatsRespDTO`
   - `MonitorBatchRespDTO`

## 实施顺序

1. 先修契约：响应字段、连接字段。
2. 再修实时终端：WebSocket、resize、输出推送。
3. 再做 AI Agent 的最小可用闭环。
4. SFTP 与监控按前端页面推进顺序实现。

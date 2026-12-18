# 会话地图（Synapse）契约

本技能描述一张「对话地图」的数据模型与接口口径：同一工作区里的会话、追问和分支被组织成
可浏览、可拖拽、可缩放的画布。宿主侧的会话日志始终是唯一事实来源；地图只保存布局、关系
与短预览，完整正文按需读取。下列规则可直接用于实现或校验任何符合本契约的地图后端。

## 1. 存储形态与版本迁移

状态文件是一个 JSON 文档：`{ version, hiddenSessionIds, workspaces }`。

- `workspaces[]`：`{ id, kind?, cwd?, title, createdAt, updatedAt, threads[] }`，`kind` 缺省为
  `manual`，自动投影产生的工作区 `kind` 为 `dsh` 且按 `cwd` 去重。
- `threads[]`：`{ id, title, parentId, sourceParentSessionId, sourceSeedLength, dshSessionId,
  dshSessionTitle, color, position, createdAt, updatedAt, messages[], pendingProcess[],
  projectionVersion }`。
- `messages[]`：`{ id, text, length, truncated, kind, sourceSeq?, sourceKind?, sourceVerified?,
  at, turn?, step?, process?[] }`；`kind` 取 `user` / `assistant` / `error` / `todo`。
- `process[]`：`{ callId, name, status }`，`status` 取 `pending` / `done` / `failed`。
- `hiddenSessionIds[]`：归档集合。被归档的会话在列表刷新时**不得**被重新创建。

写入必须走「临时文件 + 原子 rename」；读取到不可解析的文件时**禁止**自动修复或回滚备份——
状态文件是画布的唯一副本，应保持未加载状态并让每次变更拒绝执行，同时把具体文件路径写进错误信息。

迁移规则（由旧到新，每次只前进一步）：

- v1 → 每个工作区的 `events` 折叠成单条线程；v2/v3/v4 → 补齐 `hiddenSessionIds`、把 `notes`
  改名为 `messages`、清空 `pendingProcess`。
- v3 时代的独立 `tool` / `tool-result` 卡片按顺序配对折叠进前一条 assistant 消息的 `process`。
- v4 → v5：丢弃正文与工具载荷，只保留 `text`（280 字符预览）、`length`、`truncated` 与状态。
- 丢弃正文是唯一不可由重投影恢复的迁移，必须先把原文件复制成 `.v4-backup`。
- 若某线程标记为已投影（`projectionVersion` 已是最新）却存在带 `sourceSeq` 且来源未经核验的
  `user` 行，应在**加载时**把该标记置空并触发一次修复，而不是在实时事件路径上判断。

## 2. 事件投影

会话事件按 `seq` 单调投影到卡片，重复序号直接忽略，且必须在读取可能巨大的消息正文**之前**
判重。

| 事件 | 卡片 |
|---|---|
| `session/title` | 只更新线程标题 |
| `user/message` | `kind: user`；`data.source.kind` 存在且不为 `user` 时视为宿主注入行，必须丢弃 |
| `assistant/message` | `kind: assistant`，记录 `turn` / `step`，`process` 置空数组 |
| `todo/write` | `kind: todo`，逐条渲染 `[status] content` |
| `turn/end` | `reason.kind` 为 `error` / `cancelled` / `aborted` 时 `kind: error` |
| 其它 | 事件名匹配 `error|failed|failure|cancel|abort` 时 `kind: error` |

- 无 `source.kind` 的旧导入行：若正文以运行时上下文快照开头，按注入行处理。
- 预览统一截断到 280 字符并追加 `…`；`length` 记录原始长度，`truncated` 表示是否被截断。
- 工具调用与结果**不单独成卡**：按 `callId` 折叠进同 `turn`/`step` 的 assistant 或 error 消息；
  结果先到而目标轮次未出现时，暂存在线程的 `pendingProcess`，等该轮出现再挂上。
- 线程尚未有标题且首条是 `user` 消息时，取正文压缩空白后的前 42 字符作为标题。
- 一个空正文的 assistant 步骤仍可拥有工具，但**不得**制造 user 轮次。

## 3. 修复（重投影）

对已存线程做来源修复时，只有序号精确匹配的消息可以替换或删除；本地笔记与日志中不存在的行
必须保留。

- 以「确定性排序」合并：有 `sourceSeq` 的按序号，无序号的本笔记紧随其前的锚点序号。
- 旧工具条目按 `callId` 与快照比对后保留未在本次快照出现的部分。
- 只有当日志完整扫描成功（未超限、未损坏、未截断）时才写回 `projectionVersion`。
- 修复首次写入前用 `COPYFILE_EXCL` 备份原文件，已存在备份则忽略 `EEXIST`。

## 4. 正文分页与体积上限

地图只存预览，整轮正文由 `/threads/:id/full` 一类接口按需返回。序列化 UTF-8 字节上限：

| 项 | 上限 |
|---|---|
| 单页消息数 | 20 |
| 选择器数 | 40 |
| 响应体 | 512 KiB |
| 单条消息 | 128 KiB |
| 正文字段 | 64 KiB |
| 单个工具字段 | 8 KiB |
| 工具过程 | 64 KiB / 12 条 |
| 请求体 | 32 KiB（批量 4 MiB） |

- 截断必须按 JSON 字节预算二分（控制字符一个可占 6 字节），不得切开代理对。
- 日志读取上限：压缩 8 MiB、解码 32 MiB、单帧 8 MiB、单行 2 MiB、缓存 8 MiB / 4 条、
  并发 2、待读 16。超限抛可读错误，提示去宿主查看全文。
- 超限的普通请求体在排空后拒绝以复用连接；无界或停滞的上传直接关闭连接。
- 保留的文本必须拥有独立的小块分配（重新编码一次），避免 V8 切片把整行大 JSON 留在内存里。

## 5. 存储锁与并发

同一 profile 跑两个网页实例会互相覆盖画布，必须显式告警而非静默丢数据。

- 锁文件为 `<dataFile>.lock`，内容 `pid:uuid`，用 `wx` 独占创建。
- 陈旧判定：进程已不存在即陈旧；文件 mtime 超过 60 秒也算陈旧；持有者 PID 等于自身时不算陈旧。
- 抢不到锁时：标记 dirty、安排 2 秒重试、抛 `SYNAPSE_STORE_LOCKED` 并给出可读中文提示。
- 释放锁前必须核对内容与自身 owner 一致，绝不删除其它写入者的锁。
- 若写入前的文件 mtime 与上次已知值不同，说明有第二个写入者，需告警一次。
- 延迟写入合并：事件投影的保存以 800 毫秒窗口去抖，重试定时器需 `unref()` 以免拖住进程退出。

## 6. 接口与错误

- 工作区：列出/创建；线程：创建、分支、更新标题与坐标、删除（级联子分支并写入归档集合）。
- 分支在浏览器拿到 fork 响应与会话 `session/created` 事件之间可能竞争，两条路径必须解析到同一节点。
- 坐标四舍五入并夹在 `[-2000, 5000]`；标题上限 120 字符、笔记上限 4000 字符、颜色取五个预设之一。
- 错误一律返回可读文本：`InputError` → 4xx 提示，`NotFoundError` → 「工作空间不存在」/「节点不存在」，
  存储错误 → 具体文件路径与原因。
- 子路径部署（如 `/dsh/`）需由反向代理剥掉前缀；Host 校验只接受 localhost、127.0.0.1 与配置里
  额外声明的 `trustedHosts`。

## 7. 边界

本技能只描述数据与接口契约。地图自身的网页界面、客户端注入与宿主路由属于宿主 UI 面，
AGH 社区插件面没有对应入口，本包不声明、也不伪造等价的本地通道。

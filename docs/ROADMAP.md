# ReflexionOS Studio 分阶段路线图

新增用户授权范围（2026-11-28）：[三平台桌面控制](COMPUTER-CONTROL.md)。
首版工具与平台执行层单独交付；三平台真机（含 Wayland Portal）仍需验收，完整无障碍树后续扩展。

## 当前状态（2026-10-17）

Phase 1A 全部完成；Phase 2 的技能（Skills）、记忆（Memory V2，文件即记忆）与 MCP 子集已完成，其余待办如下：
工具（`file.*`/`shell.execute`）、审批与权限 Profile、技能斜杠激活、文件即记忆注入与 remember、MCP 工具桥（stdio,默认 ask 审批）均已接入对话链路与 UI。

2026-10-17 的 UI 与可靠性审查记录见 [UI 调整与代码审查](REVIEW-AND-UI-2026-10-17.md)。下一步优先完成 CEF / Terminal 跨平台与真实模型验收，再推进后续功能；待验收项不计为完成。

## Phase 0：Architecture Foundation（已完成）

项目骨架、总体架构和协议边界文档。

## Phase 1A-0：Bootstrap（已完成）

Tauri 启动页、TypeScript Runtime 和 Rust sidecar 启动/监控、JSON-RPC 握手、状态展示和优雅关闭。Rust 未 ready 不阻塞 Chat。

## Phase 1A-1：Chat Core（已完成）

OpenAI-compatible Provider、Secret Store、Project/Session/Message/Run、Primary Agent、Session Context、SSE 流式 Chat、Stop、Retry、错误处理、SQLite 历史恢复。验收标准是冷启动、首配、流式回复、重启后历史仍在。

<span>注：上线范围已按后续阶段扩展——Tool Calling、文件/Shell、审批、Skills 与 Memory 均已实装（见 Phase 1A-2 / Phase 2）。</span>

## Phase 1A-2：System Tools（已完成）

Rust File/Shell Service、Workspace 边界、read-only/workspace Profile、Chat Approval、短期 ApprovalGrant、Tool Trace、超时、取消和工具恢复。

## Phase 1B：Workspace Surfaces（进行中）

- **已完成第一阶段（2026-08-31）**：异步 Workspace Indexer（纯 TS worker、progress/cancel/stale/failed 状态、忽略目录与符号链接、快照落库+版本号）、文件树（按需懒加载，经 Rust 侧 workspace 边界）、文件/文档查看器（行号、复制、跳转行、分段加载、Markdown/JSON 预览）、Git 变更面（`git.status`/`git.diff`：文件状态列表 + 单文件 diff 预览，只读查看与定位）、`workspace.*` 命令与白名单、工作区页面 UI。
- **已完成第二阶段（2026-08-31）**：Asset Store（数据目录隔离、sha256 元数据、导入/列表/预览/删除/复制引用，`asset.*` 命令）、ResourceLink（消息内 `workspace://`/`asset://`/https 引用渲染与点击分发——查看器定位行列、资产预览、系统浏览器安全打开）、会话变更文件列表（2026-10-07 收敛：仅汇总成功工具变更，文件/资产引用保留在正文，移除独立 Artifact 卡）；导出/下载/系统应用打开留后续阶段（需权限）。
- **待完成**：安全 URL 系统浏览器打开（已就位，Browser Surface 的 macOS 用户浏览已默认启用，持久配置/清理/下载与权限治理已接入；本机验收和剩余门槛见 `BROWSER-ACCEPTANCE-2026-10-13.md`，Windows/Linux 待验收）。Git 写操作已交付方案 A 子集（编辑器保存 + stage/unstage/commit/fetch/push/pull(--ff-only)/分支创建与切换，UI 直接动作免审批、内存脏 buffer 三键守卫），提交历史浏览（分页 log/commit 文件/diff/基于 commit 建分支与分离切换）与远程管理（remote 增删列表、远程分支检出为本地跟踪、发布=推送）已随增补批交付；剩余 discard/amend/stash/force-push/删远程分支/revert-reset 仍待后续,须经明确命令与权限策略（集成终端已作为 Phase 2 Terminal Surface 交付，见下）。

## Phase 2：Agent Platform（进行中）

- **开发者页面（2026-10-22）**：用量概览、分页 Run / 工具记录、父子 Run 导航、canonical 工具详情、逐轮模型用量与标题 / 摘要辅助用量、单工具阶段耗时；设计与统计口径见 [开发者页面](DEVELOPER-SURFACE.md)。Windows/Linux 真机验收待执行。

- **已完成子集**：Skills（4 个内置技能、斜杠激活、skill.use）；Plugin Foundation（标准 `SKILL.md` 包 + 可选 `plugin.json` v1 扩展契约、能力/权限/兼容范围声明、本地文件与目录/工作区/Git HTTPS 安装、拖拽、预览确认、版本更新、原子替换与回滚、启停/卸载/隔离/状态持久化与管理 UI；旧 `<dataDir>/skills` 包启动迁移）；MCP（stdio 协议 client、管理服务、工具桥默认 ask 审批、设置页面板）。
- **已完成（2026-09，Memory V2 文件即记忆）**：AGENTS.md/MEMORY.md 四层注入 + memory.remember 免审批工具 + 指令页；A2 自动提取-合并-召回链路整体移除（v23 迁移删 memories/FTS/memory_jobs 表，不搬迁数据）；检索式记忆（mem0 直连原始对话数据）列为候选后续项。
- **已完成（2026-09，Agent Loop Hardening 与 Context Engine V2）**：完成状态机（只有 stop 且无工具才算完成；length 限次续写；provider_protocol 如实失败）、Atomic Run Finalizer（单事务终态收敛）、Atomic Frames 与请求前校验、副作用感知调度（read 并行/mutation 串行/ToolCall 批量预建）、Loop Guard（重复/无进展拦截）、Run 预算（时长/token/工具数/续写）、增量 Context Checkpoint（source hash/single-flight）、AgentSettings 新预算字段与设置页循环分组。
- **Terminal Surface（集成终端）**：设计与范围见 `docs/superpowers/specs/2026-09-12-integrated-terminal-design.md`，架构定位见 `ARCHITECTURE.md` §13。**W0–W4 macOS 已验证**（事件信封 1.1 与 terminal 契约冻结；portable-pty 纵向切片；后端多会话服务 + attach/ack/窗口背压/公平调度；前端多标签保活面板 xterm v6；故障矩阵 26/26、性能门槛 P0/P1/P2 实测全 PASS——见 `docs/TERMINAL-SPIKE-REPORT.md` §9/§11；打包冒烟见 §12）。**GUI 人工清单待执行**（`docs/TERMINAL-GUI-ACCEPTANCE.md`）；**Windows/Linux 待对应环境真机验收，不得宣称三平台完成**。发布入口开关：构建期 `VITE_TERMINAL_DISABLED=1`，或运行期 localStorage `terminal.forceDisabled='1'`（逃生舱，重启后生效）——禁用新建终端入口（顶栏按钮隐藏、create/recreate 拒绝），已打开的终端不受影响。`terminal.*` 不注册为 Agent 工具。
- **已完成（2026-09，权限模型 V2 / Codex 风格）**：`permissionMode + trusted` 双轨合并为三档 `PermissionPreset`（谨慎模式 / 工作区读写 / 工作区完全允许）+ 会话级 `ask-everything` 覆盖项 + 两段确认的 Danger 租约（capability fail-closed）；文件审批绑定"操作 + 工作区相对路径"精确资源、Shell 按 token 前缀会话规则（复合命令只允许一次）、工作区外走显式提权（escalated 档 + 提权根 digest 绑定）、网络授权收敛到 shell rule 维度；grant 升级 ApprovalGrantV2（source/subjectDigest/sandbox），Rust 按实际请求重算 digest 复核并落实 read-only/workspace-write/escalated 三档沙箱（macOS 真机验证，Linux 渲染完成待真机、Windows 提权沿用受限令牌待真机）；审批 UI 重构为单焦点队列 + choice 驱动（Runtime 下发 choices，前端只回传 choiceId）。协议 1.1→1.2（握手 fail-closed，legacy message.send 字段兼容一个版本）。设计见 `docs/PERMISSION-MODEL.md`。**Windows/Linux 运行时边界待对应真机验收；Danger 在 Linux（待真机）与 Windows（无可验证凭据守卫）保持 fail-closed，不得宣称三平台完成。**
- **待完成**：Provider/Tool Plugins（动态代码隔离模型确定后开放）、Browser Tool 后续批次（登录、跨站与写入提交；公开同源点击/普通输入已按用户请求实现，见 BROWSER-AGENT.md）、检索式记忆（mem0 候选）、更完整的资产检索；权限规则持久化（当前刻意 session-only）与 Windows Danger credential guard spike。

Browser B2–B3 macOS 收尾与验收记录保留；B4 静态导航/只读快照已移除；内置受管 Playwright MCP 首批导航/读取/关闭已实现。见 [B4 设计](BROWSER-AGENT.md) 与 [验收报告](BROWSER-ACCEPTANCE-2026-10-13.md)。

## Phase 3：Multi-Agent Orchestration（进行中）

- **动态受控委派子集已完成**：Primary 通过 `task` 动态创建独立 Agent 实例；支持模板收窄、最大 4 层递归、整棵树共享的数量/并发/时间/token 预算、独立上下文与 Session、取消/恢复、结构化结果（摘要、资源链接、Changed Files、usage）及观测 UI。父 Run 可委派可写子 Agent，但权限、工具集和审批边界只能收窄；契约见 `docs/MULTI-AGENT.md`。
- **写入协调已完成**：根级 mutation coordinator 串行化兄弟写入；Rust 侧以 `mtime + size + sha256` revision 拒绝陈旧写；冲突返回 `file_revision_conflict`，成功变更记录 receipt 并聚合到 Changed Files。
- **仍待完成**：跨层树的完整续跑 checkpoint、更丰富的变更归属/冲突解决体验，以及更完整的撤销/preimage 治理；外部 delegation 生命周期写命令仍保持拒绝。

> 设计延伸：「自然语言生成结构化节点（每个节点作为一个 Agent）」的契约、生成管线、存储
> 的早期草案见 `docs/NL-TO-STRUCTURE.md`；固定 Workflow 编排已退役；当前方向见 `docs/AGENT-COLLABORATION-2026-10-14.md`。

> 委派创建/终态写入仍只允许 Runtime 内部 `task` 链路，外部 `delegation.create/update/attach_child_run` 保持 unsupported；UI 仅可调用受控 `delegation.cancel`。`enableChildRuns=false` 是全局逃生开关。

## Phase 4：对话驱动的 Agent 协作

以主对话为默认入口，Primary 自主规划、动态委派、验证与交付。Agent 页面管理角色职责、领域、全局/项目作用范围、用户预设模型/思考等级、工具与权限上限；右侧协作 Surface 展示真实计划、Agent 树和会话轨迹。协作方法保存为声明式 Skill，不要求手动编排。原 W0–W5 Workflow 实现保存在 codex/archive-workflow-2026-10-14，主分支移除执行与生成入口，历史存储兼容保留。设计见 [对话驱动的 Agent 协作](AGENT-COLLABORATION-2026-10-14.md)。真实模型、三平台 GUI 与长稳需实际验收。

## Phase 5：Multimodal Agent（图片 Chat 子集已接入）

图片 Chat 子集（2026-10-09 用户明确请求）：图片选择/粘贴、Asset 会话存储、消息预览、OpenAI Chat/Responses 与 Anthropic 原生视觉输入、历史/队列/重试/编辑重发；边界与验收见 [多模态 Chat](MULTIMODAL-CHAT.md)。

图片生成与参考图编辑（2026-11-14 用户明确请求）：通过 OpenAI Responses 聊天模型和 `image_generation` 接入，生成结果以会话资产持久化。见 [多模态 Chat](MULTIMODAL-CHAT.md)。

仍未开始：图片转视频及导出流程、音频/视频输入、视频生成、异步媒体任务、版本和 ComfyUI Backend。

## Phase 6：Desktop Hardening（未开始）

平台级 Rust Sandbox、插件隔离、资源限制、激活码许可（离线优先、设备绑定、宽限期与撤销）、签名、公证、自动更新、崩溃诊断、版本回滚和备份恢复。

## 跨阶段约束

- Chat Core 不依赖 Rust ready；工具能力依赖 Rust；
- 不做账号登录（仅云功能阶段引入）；激活码许可属 Phase 6，之前不实现任何授权门禁，`license.*`/`licensing`/`activation-required` 为保留命名；
- Event Log 是审计/通知输入，MVP 以 canonical tables 为准；
- 新阶段不得把后续能力反向塞入前一阶段；
- 所有用户可见操作必须有错误、取消或恢复语义；
- 旧 `ReflexionOS` 仅作参考，新项目不依赖旧 Python 服务。

计划模式支持临时 Markdown 方案、工作区审阅入口、审批快照与终态安全清理，属于现有 Chat 的交互与恢复能力，详见 [计划模式设计](PLAN-MODE.md)。

Browser 基础扩展（2026-10-11）：右侧多标签保活、标题、关闭、独立导航历史
与共享临时 Cookie 已实现。直接 Chrome/Edge 迁移、Keychain 密码存储/手动填充
为 macOS 原生适配；Windows/Linux、Safari/Firefox 迁移未开放。
B4 内置受管 Playwright MCP 首批导航/读取/关闭已实现，交互工具仍待后续。

浏览器设置及能力交付按 [BROWSER-SETTINGS-PLAN.md](BROWSER-SETTINGS-PLAN.md) 执行：
B1 设置与路由 → B2 三平台用户浏览及数据治理 → B3 下载/网站权限/自动填充 →
B4 Agent 读取与操作 → B5 站点工具。前三批属于 Surface 产品能力；后两批属于 Phase 2 Browser Tool，
均需独立验收，设置界面不得提前表现为可用。

- 2026-10-16 用户授权扩展：browser.execute 统一动作及静态受限 Playwright 风格脚本，支持滚动/拖拽/键盘/截图；计划逐次审批、截图资产与视觉模型接线，不开放任意 JS/Node、登录凭据或网络写入。跨平台实现共用，Windows/Linux GUI 待真机验收。

### 文件树用户操作（2026-11-20）

文件树增加上下文菜单：新建文件/目录、重命名、复制相对路径和永久删除。
用户直接动作经 runtime-client 的 `workspace.file_mutate` 到 Runtime，再由 Rust
在 workspace 边界内执行；不复用 Agent 审批 grant，不向 Agent 暴露 UI 入口。
新建与重命名在树内原位输入（Enter 确认、Esc/失焦取消），新建拒绝覆盖，根目录不可删除/重命名；删除需明确确认，移动/删除先走脏缓冲守卫。
macOS、Windows、Linux 共用 Rust fs；名称输入按三平台可移植文件名校验。
删除为永久删除，不承诺进入系统废纸篓。跨平台真机验收仍待完成。

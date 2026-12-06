# Permission Model

本文件描述 **权限模型 V2**（Codex 风格）。设计全文与分阶段任务见仓库根设计稿；本文是落地后的稳定契约说明。核心不变量：**权限决策（是否要问）与 OS 沙箱（获批后能碰什么）正交**；审批只能在硬边界内扩权，任何档位/提权/Danger 都不得旁路 no-read 机密清单与工作区根保护。

## 1. 三档日常权限预设（PermissionPreset）

替代旧的 `permissionMode`（workspace / read-only）+ `trusted` 双轨，合并为单一枚举：

```ts
type PermissionPreset = 'workspace-read' | 'workspace-write' | 'workspace-full'
```

| 档位              | 读取/list/glob/grep | write/edit/mkdir | move      | delete    | Shell 默认           | 工作区外       |
| ----------------- | ------------------- | ---------------- | --------- | --------- | -------------------- | -------------- |
| `workspace-read`  | automatic           | ask              | ask       | ask       | ask                  | ask escalation |
| `workspace-write` | automatic           | automatic        | automatic | ask       | rule/ask             | ask escalation |
| `workspace-full`  | automatic           | automatic        | automatic | automatic | automatic in sandbox | ask escalation |

- **默认值保守**：缺省与 legacy 迁移都回落到 `workspace-read`，升级不静默扩大写权限。
- `workspace-read` 不是旧的 `read-only`（denied）语义：写/Shell 会**询问**，而非直接拒绝。
- `workspace-full` UI 可显示"完全允许"，但辅助说明必须写"仅工作区内"；它**不等于无沙箱**，也不自动打开网络。
- **无工作区会话**：`file.*` 一律拒绝；Shell 只能通过显式提权请求进入审批。

`workspace-full` 的凭据仍走 Rust `require_grant`，只是决策为 automatic 时 Runtime 以 `preset` source 签发精确 grant。

### 1.1 会话中的应用工具

| 操作                                 | 会话权限                                                             |
| ------------------------------------ | -------------------------------------------------------------------- |
| 查询当前会话的历史                   | 读取。独立会话可读取自身历史                                         |
| 查询当前项目的历史                   | 首次审批，可在当前会话复用对该项目的读取授权                         |
| 预览当前项目工作区内的技能包         | 读取                                                                 |
| 安装、保存或更新当前项目的技能       | 写入。安装和更新的来源须位于工作区内才可按档位自动放行               |
| 创建或修改当前项目的团队配置         | 写入                                                                 |
| 删除当前项目的团队或团队成员         | 删除                                                                 |
| 全局技能包操作或工作区外的技能包来源 | 需审批，可在本会话复用同一操作、真实来源路径、作用域和更新目标的授权 |
| 保存全局技能配置或变更全局团队配置   | 逐次审批                                                             |

「所有操作均询问」开启后，上述工具逐次审批。计划模式允许查询历史和预览技能包。技能和团队配置的写入需要执行模式与主 Agent。

## 2. 高级审批覆盖项（ApprovalOverride）

"所有操作均询问"不占日常下拉，而是**会话级内存覆盖项**：

```ts
type ApprovalOverride = 'default' | 'ask-everything'
```

`ask-everything` 下读取/写入/删除/Shell 全部进入 ask；硬拒绝仍为 denied。仅当前会话生效、不持久化。命令：`permission.approval_override.set/get`。

## 3. 高级 Danger 能力（session lease）

Danger 不属于 `PermissionPreset`，是需要单独启用的**高风险会话租约**，两段式确认：

```
danger.prepare({sessionId}) -> {challengeId, expiresAt, warning, capability}   # challenge ≤60s、单次消费、绑定 session
danger.enable({challengeId, acceptedRisk:true}) -> {lease}                     # 校验平台 capability 后签发 ≤30min 内存 lease
danger.disable({sessionId}) -> {disabled}
```

- 生命周期事件 `danger.changed`（session 作用域，携带 lease/reason）驱动 UI 常驻红色状态条与倒计时。
- 生效后：工作区内外普通文件与 Shell 不再逐次审批、Shell 网络不再单独审批；但 **no-read、Provider secret、日志脱敏、进程树回收仍生效**；`file.*` 仍是工作区相对契约，系统范围访问通过 `shell.execute` 走 `danger` 沙箱档。
- lease 不进消息参数、不由模型控制、不随队列项复制；会话删除 / Runtime 重启 / 到期 / provider 降级 / guard 自检失败 → 立即撤销。
- **完成定义**是"最大非敏感系统访问 + credential-guard"，`DangerAccessLease.enforcement` 只有 `credential-guard` 一种，禁止裸 `NoopSandbox`。
- **三平台**：macOS Seatbelt（放开非敏感读写/网络、保留敏感 deny）、Linux bwrap（放开非敏感根/网络、保留敏感 mask）、Windows **必须**有可验证凭据拒读机制，否则 Danger fail-closed（`danger_capability_unavailable`），且不得标记为三平台完成。

## 4. 沙箱档位与权限决策分离

```ts
type SandboxPolicy = 'read-only' | 'workspace-write' | 'escalated' | 'danger'
```

Preset → Shell 默认 SandboxPolicy：`workspace-read→read-only`、`workspace-write→workspace-write`、`workspace-full→workspace-write`。一次审批 choice 必须显式声明携带的 sandbox 能力；访问工作区外用 `escalated`。任一平台无法可靠应用所选 access 时 **fail-closed**，不得降级为无沙箱后继续执行。

## 5. 审批主题、choice 与会话规则

### 5.1 ApprovalSubject（Runtime 构造，模型不可提供）

`z.discriminatedUnion('kind', ...)`：`operation`（MCP/其它，operation 级）、`workspace-path`（operation + 规范化相对路径）、`shell-command`（commandDigest + displayCommand + prefixCandidate? + escalation + network）。授权身份用 digest 与结构化规则，`displayCommand` 仅 UI、脱敏限长。

### 5.2 choice 驱动

`approval.required` 增加 `subject / risk / context / choices`（均为兼容历史回放而可选，live 审批由 Runtime 保证全量下发）。`ApprovalChoice = {id, decision, presentation, label, description?}`，`presentation ∈ primary / session-menu / secondary` 只决定按钮位置，**不携带授权 effect**。`approval.resolve` 只接受 `{requestId, toolCallId, choiceId}`；Runtime 验证 choiceId 属于当前 pending，查服务端保存的真实 effect。旧的 `decision + scope` 不再是权威输入。

### 5.3 会话规则（内存态，`ApprovalGateway`）

- `workspace-path`：sessionId + workspaceRoot + operation + 精确 path。
- `shell-prefix`：sessionId + workspaceRoot + interpreter + prefix[] + sandbox + network。

规则只在内存：会话隔离、工作区隔离、Runtime 重启失效、`session.delete` 主动清理、切项目不复用、不写数据库/事件/工作区文件。

## 6. 文件工具授权（资源级）

模型仍只传工作区相对路径；Runtime 审批前拒绝绝对路径与 `..`、规范化为协议级 `/`；Rust 继续 canonicalize、符号链接逃逸与最终 workspace 边界；grant 保存 `subjectDigest`，Rust 按 operation + 规范化相对路径重算比对。各工具的 session choice：

| 工具          | 会话 choice                   | 说明                        |
| ------------- | ----------------------------- | --------------------------- |
| `file.read`   | 本会话允许读取此文件          | 精确 path                   |
| `file.list`   | 本会话允许列出此目录          | 精确目录，不递归授权子树    |
| `file.glob`   | 本会话允许本次 pattern        | 不扩大为全工作区读取        |
| `file.grep`   | 本会话允许本次 path/glob 范围 | 不把搜索文本写进 key        |
| `file.write`  | 本会话允许写入此文件          | 先读后写仍生效              |
| `file.edit`   | 本会话允许读取并编辑此文件    | 原子生成 read + edit 两规则 |
| `file.mkdir`  | 本会话允许创建此目录          | 精确 path                   |
| `file.move`   | 不提供通用 session choice     | from/to 一次性审批          |
| `file.delete` | 不提供 session choice         | 前三档逐次审批；full 自动   |

## 7. Shell 命令前缀与会话规则

`shell.execute` 参数扩展：`sandbox_permissions: 'use_default'|'require_escalated'|'require_unsandboxed'`、`justification?`、`prefix_rule?`。`require_escalated` 必须携带非空 justification（`ShellExecuteParamsSchema` refine）。

### 7.0 单次解除沙箱（用户显式授权）

`sandbox_permissions="require_unsandboxed"` 必须提供非空 `justification`，不得携带 `additional_write_roots` 或 `prefix_rule`。它独立于路径提权和 Danger：即使 workspace-full、Danger 或会话规则生效，也必须逐次向用户请求批准，仅提供“解除沙箱并执行一次”和“拒绝”。计划模式仍禁止执行 Shell。

审批明确展示命令、工作目录、理由，以及文件读写、敏感路径和网络的 OS 沙箱限制均将解除；不获得 sudo/管理员身份。拒绝或取消不得执行，不自动静默重试，不生成会话规则。网络开放包含在本次审批内，不另弹网络卡。

Rust 只接受 shell.execute 的 source=once、sandbox=unsandboxed、sandboxNetwork=true 且无额外根的有效 grant，重新验证命令/cwd/digest/时效并消费一次性 grant 防重放。macOS/Linux 使用系统 sh；Windows 使用 cmd；都沿用超时、输出限额、取消和进程树回收。此模式不依赖沙箱 provider 可用性，结果记录 active=false/provider=none/access=unsandboxed；它是明确授权的独立执行路径，不是沙箱故障降级。这里的 `unsandboxed` 仅表示不附加 ReflexionOS 的沙箱包装，不检测或解除父进程继承的外部沙箱、操作系统权限、macOS 隐私授权或 Windows 令牌限制，不能作为排除 EPERM 权限问题的证据。

安全承诺例外：本模式无法强制保护凭据文件，用户批准即接受其 OS 隔离边界解除；Agent 仍不得主动读取或外传凭据，file.* 与其它沙箱模式的敏感拒读规则不变。

### 7.1 显式提权范围与执行预检

`require_escalated` 必须同时提供非空 `justification` 和 `additional_write_roots`（1–8 个绝对路径）；不再从命令字符串猜测写入目标。路径可以含空格或 Windows 反斜杠，但不展开 `~`、环境变量或 shell 表达式。命令隐含的缓存、配置与锁文件位置必须一并申请；拒绝空范围，不产生无效审批。

Runtime 在弹卡前调用内部 Rust `shell.prepare_escalation`：检查 provider、工作区/cwd、路径深度和敏感范围，解析符号链接，返回规范化范围。该接口仅做元数据校验，不读取内容、不创建路径、不授予权限。审批 subject 顶层展示全部规范化 `escalationRoots`，同一数组参与 digest 并进入 grant；执行时再次校验，路径解析改变则拒绝并要求重新申请。提权始终只允许一次，取消、拒绝或预检失败均不得执行命令。

macOS Seatbelt 支持明确文件或目录（包括尚未创建的目标）；Linux bwrap 与 Windows 受限令牌要求范围已经存在，缺失目标应显式申请合适的现存父目录，绝不静默扩到父目录。系统根、凭据目录及其祖先仍拒绝；无法应用的 provider 在审批前报错。普通操作系统权限仍然有效，审批不授予管理员身份。Linux 的 TMPDIR 始终指向专用临时目录，不受附加范围顺序影响。Windows/Linux 的真实平台验收须分别在对应平台执行。

本期只为**简单单命令**生成 session prefix choice；出现多命令/控制符（`;` `&&` `||` `|` 换行 `&`）、重定向、命令替换、`eval`/`exec`/`sh -c`/`bash -c`/`cmd /C`、无法闭合引号、环境变量前缀、动态可执行名等任一形态时**只允许一次**。前缀匹配基于 **token**（禁止 `startsWith`），至少含可执行文件 + 一个稳定子命令；`git push --force`/`reset --hard`/`clean`/删除类只允许一次；deny/always-ask 优先于 session allow；cwd/sandbox/network/interpreter 参与 rule identity，read-only 规则不得在 write/escalated 执行中复用。

分类器解释器：macOS/Linux `/bin/sh -c` → POSIX tokenizer；Windows `cmd.exe /C` → cmd tokenizer。PowerShell 不属本期执行器。若未来 `sh`→`bash`，分类器与执行器必须同批切换并回传实际 interpreter。

## 8. Grant V2 与网络绑定

所有来源（once / session-rule / preset / danger-lease）都为当前实际请求签发短期 `ApprovalGrantV2`：`{version:2, grantId, requestId, sessionId, workspaceId, operation, source, subjectDigest, sandbox, sandboxNetwork, expiresAt}`。Rust 依实际请求重算 digest 复核；session rule 只决定"是否免问"，不得把旧 grant 原样复用给新命令。

网络：once 批准只进当前精确调用 grant；session 复用要求命中同一 `shell-prefix` rule 且 `network=true`；无 prefix 的复合命令不得创建 session 网络授权；`workspace-full` 仍需首次网络审批；有效 Danger lease 自动放行网络但 grant 显式记录 `sandboxNetwork=true`；Rust 在 `allowNetwork=true` 时继续复核 `sandboxNetwork=true`。

## 9. 沙箱模式永久硬拒绝（优先于 preset / session rule / escalation / Danger）

单次解除沙箱的 OS 边界例外见 §7.0；Agent 的机密访问禁令仍有效。

AGENTS.md 第 12 节 no-read 清单；Provider secret 及 `secretRef` 原值、数据目录 `secrets.json`；工作区根删除；绝对路径 / `..` / 符号链接逃逸；未声明网络；无效/过期/资源不匹配/命令不匹配的 grant。`require_escalated` 只扩展本次命令允许访问的非敏感路径，不关闭敏感拒读与日志脱敏。

## 10. 兼容与迁移

- 协议 `PROTOCOL_VERSION` 从 `1.1` 提升到 `1.2`（TS 与 Rust 同步）；握手不一致 fail-closed。
- 开发态旧前端混用：未提供 `permissionPreset` 回落 `workspace-read`；一版本内兼容读取 legacy `permissionMode/trusted`（workspace/read-only→workspace-read、trusted=true→workspace-full），新字段优先，下一协议版本删除 legacy。
- localStorage 由前端一次性迁移到 `reflexion.permission-preset.v2`，失败回落 `workspace-read`。session rules / Queue / Grant 均内存态，无 SQLite migration。

## 11. 稳定错误码

`permission_denied`、`approval_choice_invalid`、`approval_subject_mismatch`、`shell_rule_not_reusable`、`sandbox_escalation_required`、`sandbox_escalation_denied`、`sandbox_policy_unavailable`、`network_approval_required`、`danger_capability_unavailable`、`danger_challenge_invalid`、`danger_lease_expired`。

## 12. 两层职责（不变）

**TS Policy Gateway**：产品层决策——preset 矩阵、ask-everything、subject 构造、session rule、grant 签发、Danger lease 编排；不能让 Rust 越过其硬边界。**Rust Enforcement**：不可绕过的底线——workspace 边界、路径规范化 / `..` / 符号链接、`subjectDigest` 复核、grant 时效与命令匹配、OS 沙箱 access 应用、命令超时、环境过滤、进程树回收、no-read 敏感拒读。

## 13. 审计

记录 permissionPreset、operation、subject 类型与脱敏摘要、choiceId、grant source、shell prefix ruleId、sandbox policy/provider、network/escalated 标志、Danger challenge/lease 的启用/撤销/到期/provider、最终状态与稳定错误码。**不得**记录文件内容、完整敏感命令参数、环境变量值、secret 或 grant JSON。

## B4 Playwright 审批（首批）

静态读取链路已移除。内置 Playwright 工具通过 browser-page subject 绑定实际操作、来源、标签与页面版本；出现审批时仅 allow-once/deny，通用会话规则与 Danger 不旁路。浏览器不再维护独立批准模式：导航、读取和关闭在三档对话权限下自动执行；点击、输入和组合操作在 workspace-read 下询问，在 workspace-write / workspace-full 下自动执行。ask-everything 始终优先，计划模式仍禁止交互，角色白名单仍生效。旧浏览器批准偏好归一化为 follow-session。导航审批展示目标来源及可选原页面，读取审批绑定精确页面版本；执行时核对实时快照摘要，陈旧页面拒绝读取。网页内容按不可信外部资料处理，用户凭据不向 Agent 开放。详见 [B4 设计](BROWSER-AGENT.md)。

## 2026-10-19 拒读边界修正

敏感路径策略以 contracts 的 `security/no-read-policy.json` 为公共数据源。工作区内也不豁免：直接文件读取、二进制预览、搜索和变更均复核敏感路径。macOS 沙箱使用 Seatbelt 固定根与名称正则。按用户明确要求，Linux/Windows Shell 保留既有执行能力与审批流程，不因未实现完整拒读而整体禁用；`require_unsandboxed` 恢复逐次审批后执行，批准不代表具备 OS 敏感拒读保证。各平台原有沙箱能力检查、授权绑定和网络审批仍保留。

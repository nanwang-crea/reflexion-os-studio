# Skill System

> Phase 1A 已落地：内置 Skill 注册表（manifest 经 contracts schema 校验）、`skill.list` 命令、
> `skill.use` Agent 工具、`/<skillId>` 斜杠激活与 `message.send` 显式 `skillId` 激活、
> `runs.skill_id` 落库（schema v6）。Phase 2 Plugin Foundation 已完成标准 `SKILL.md` 与可选 `plugin.json` 扩展契约、
> 本地/工作区/Git HTTPS 安装、拖拽、更新回滚、启停卸载、状态恢复与管理 UI。

Skill 是可发现、可组合、带约束的 Agent 能力包，描述“如何完成一类任务”，而不是直接执行系统调用。Skill 可以包含 Instructions、Tool references、Examples、输入要求、输出规范、Memory hints、权限要求和资源。

```text
Tool 负责能做什么
Skill 负责应该如何做
Agent 负责决定和执行
Workflow Node 负责固定成可视化流程
```

Skill 生命周期：`discover → validate → install → enable → load → execute → disable/update`。Manifest 必须声明版本、适用场景、依赖工具、权限、兼容 Agent、是否允许 Worker 使用和是否可被 Workflow 引用。Skill 只能引用 Tool，不能绕过 Tool/Policy 直接访问系统。

## Phase 1A 实现

- **契约**：`SkillManifestSchema`（`packages/contracts`）——id（`/^[a-z0-9][a-z0-9-]*$/`）、name、version、description、tools（信息性引用）、argumentHint；`Run.skillId` 记录激活来源；`message.send` 增加可选 `skillId`；新增 `skill.list` 命令。
- **注册表**（`apps/runtime/src/skills/`）：`SkillRegistry` 注册时以 contracts schema 校验 manifest；内置技能不合法时启动失败，外部技能不合法时隔离为 `invalid`；Registry 由 Runtime 注入，不再使用全局单例。
- **激活链路**：显式 `skillId` 优先（未知 id → `invalid_request`）；消息以 `$<skillId>` 或 `/<skillId>` 开头隐式激活（未知前缀视为普通文本，不报错）。激活后 run 记录 `skillId`，system prompt 注入该技能完整 instructions；未激活时 system prompt 注入受固定预算约束的“可用 Skills”清单段（单条 description 最多 250 字符，超预算降级为名称清单）。
- **Agent 工具**：`skill.use`（纯 TS，无 workspace 依赖）把指定技能的说明返回给模型——模型自主匹配任务与技能的通道。
- **存储**：schema v6 给 `runs` 加 `skill_id` 列（旧库自动迁移）；重试沿用原 Run 的技能。
- **内置技能**：`code-review`（代码审查）、`verify-fix`（验证修复循环）、`workspace-report`（工作区盘点）、`web-research`（网络调研）。
- **冒烟**：`scripts/smoke-skills.mjs` 覆盖清单/激活/拒绝/迁移。

## Phase 2 Plugin Foundation

### 聊天安装本地 Skill

主 Agent 使用 `skill.preview_install` 预览本地包元数据，使用 `skill.install` 安装；项目内来源的预览按会话读取权限，项目内安装和更新按写入权限。全局包操作或外部来源需要确认，可在本会话内按操作、真实来源路径、作用域及更新目标复用授权。启用「所有操作均询问」时逐次确认。计划模式允许预览，安装和更新仅在执行模式可用。参数为 `path`（本机绝对路径或当前项目相对路径）与 `scope`（project/global），项目身份由 Runtime 绑定。预览只返回包元数据与是否已安装，不返回任意文件正文；安装复用现有包校验、暂存、原子落盘及注册表刷新，直接返回最终结果，不以任务创建代替安装成功。它是受审批的包生命周期入口，不扩展通用文件工具的 Rust 工作区权限。

单个 SKILL.md 仅导入该文件；目录保留受支持的 scripts/references/assets（含二进制），不执行脚本，不用 skill.save 重写第三方包。敏感来源、符号链接与危险包条目拒绝；重复 ID 不覆盖，更新继续使用技能页现有入口。macOS/Windows/Linux 共用 Node 路径与现有安装器，绝对路径按宿主平台解释，不接受异平台路径。安装成功后当前 Run 可用返回的 ID 调用 skill.use，后续 Run 自动获得刷新后的清单。Git 来源继续使用技能页，本次聊天入口只支持本地包。

预览、安装和更新共用包目录校验，复制到暂存目录时再次检查。校验覆盖空目录、隐藏或受限条目、链接、条目类型、文件数量和大小、清单及技能正文。允许忽略的仓库元数据和不支持的普通根目录条目会在技能页和聊天预览中提示。聊天预览也返回已安装技能的作用范围，便于选择更新目标。可预期的包错误使用同一套诊断，聊天工具返回 `tool_error` 和结构化的 `data.reason`，涉及包内条目时提供 `data.entry`。修正来源包后可重新预览。

- 全局 `<dataDir>/skills/<id>/` 与项目 `<workspace>/.reflexion-os-studio/skills/<id>/` 启动发现与手动重扫；标准 `SKILL.md` frontmatter 是可移植元数据源，`plugin.json` 仅为可选扩展；普通包安装时从 SKILL.md 内部规范化并保存安装记录，不生成 plugin.json；加载 Markdown 说明；脚本按需经现有 shell.execute 沙箱与权限执行，不在安装/加载时运行，也不在 Runtime 主进程 import/eval；
- `plugins` 表（schema v26）持久化完整 manifest、版本、来源、启停、错误与安装路径；旧 `<dataDir>/plugins` 安装启动迁移到新位置，保留原包且不覆盖目标；

- `plugin.preview/install/update` 支持本地文件/目录、当前项目相对目录和无凭据 HTTPS Git 源；安装先校验再复制，更新以 stage/backup/rename 原子替换并在失败时回滚；
- 外部技能启用后与内置技能共用斜杠激活、`skill.use` 和 system prompt 清单；停用/无效后从三条链路同时隔离；
- 外部技能支持 global/project 作用域；project Skill 绑定项目，只对该项目会话的清单、`$skill`/`/skill` 和 `skill.use` 可见；
- 技能页支持拖拽、本地选择、Git URL、权限预览确认、更新、启停、卸载与重扫。

内置 `$skill-creator` 通过 `skill.save` 保存/更新完整包，审批展示正文及文本资源；`skill.prepare` 提供按 Run 隔离的临时快照、清单、按需文本与实际 Node 路径。资源不是 Asset Store 资产。详细限制和验证见 [Skill 创建与脚本资源](SKILL-CREATOR.md)。

协作过程的可见状态来自真实执行事件：模型开始请求时显示等待响应；工具参数流到达时通过 run.model_activity 显示准备调用，完整参数可解析后才补充子任务名称。此阶段不创建 Delegation、不执行未完成 JSON、不传输参数正文。真实子任务运行时显示活动数量并可打开已有执行轨迹，结束/失败/取消后移除等待状态。参数进度按调用身份和显示信息去重，禁止逐 token 驱动界面刷新。

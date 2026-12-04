# 运行、采集与私有数据

## 运行契约

先 `skill_prepare`，使用其真实返回的 `nodeExecutable` 和 directory，不硬编码 Node 安装位置，不以系统 node 冒充快照验证。调用 shell 时 cwd 为工作区相对路径（通常 `.`）。下列尖括号仅表示需替换的真实值，不是可直接执行路径：

```text
"<nodeExecutable>" "<directory>/scripts/cli.mjs" help
"<nodeExecutable>" "<directory>/scripts/cli.mjs" doctor --workspace "<真实工作区绝对路径>" --data-root data/job-agent --input data/job-agent-input/empty.json
```

empty.json 内容为 `{}`。除 help 外所有命令必需显式 workspace/data-root；输入用工作区相对 `--input` JSON 文件，或省略后从 stdin 读取（空输入为 `{}`）。help 不接受参数。输入 UTF-8、上限 2 MiB，未知字段拒绝。doctor 也会打开/初始化数据库，所以必须提供私有数据目录；安装验证另用 `data/job-agent-install-check/`，不接触生产数据。

输出一行 JSON：成功 `{ok:true,data:...,warnings:[]}`；失败 `{ok:false,error:{code,message,retryable},data:null}`。退出码 0 成功，2 输入/路径/批准错误，3 状态/hash/去重/限额冲突，4 能力不足，5 存储/内部错误。检查退出码和 ok；不能只看命令发出。需支持 node:sqlite DatabaseSync 的 Node（实现曾以 22.21.1 为目标，实际环境以 doctor 为准）。岗位处理命令离线运行。JobPilot 导入命令需要连接本机的 JobPilot 服务。

## 岗位审核流水线

`jobs.stage` 输入 `{jobs:[...]}`，每项只接受 platform/company/title 必填，sourceJobId/url/contact/description/city/salaryMin/salaryMax/skills/observedAt/sourceRef 可选。缺省值用省略字段而非 null；数组使用字符串数组。保留实际观察时间及来源证据，不杜撰页面内容。平台名会转小写、字符串修剪、skills 去重排序、URL 去片段与常见追踪参数。

身份优先 platform+sourceJobId，否则规范 URL。二者都没有时生成 unresolved 身份，可供人工复核但禁止对外动作；URL 与后续发现的 source ID 不会自动合并，交人工核对，不能假定已去重。

`jobs.stage` 返回 stageId、createdAt、jobs、previewHash，仅写 stages。Agent 必须审阅完整返回内容后，用真实返回值构造：

```json
{"stageId":"实际返回值","previewHash":"实际返回值","approved":true,"actor":"studio-agent","note":"逐项与可见来源核对；未知薪资省略"}
```

`jobs.approve` 原子写 jobs，已批准的相同 stage 重放幂等；错误/变更要重新暂存审核，不修改 DB 或自行计算替代批准。正式岗位先入库，再筛选匹配，match.rank 的评估另行持久化；jobs.filter 本身只返回判断。

薪资字段与 profile.minSalary 均按人民币税前月薪元。明确标注 20–30K 元/月税前可转换 20000–30000；“面议”“年包”“税后”“外币”或缺周期不自动猜测。额外薪数/奖金不能擅自摊入月薪。原文留 description/sourceRef；确定无法统一的约束留待人工确认。脚本仅校验整数和上下限，不校验币种/周期语义。

## 简历版本与文本真实性

建议用户将授权处理的文件放私有 `data/job-agent/inbox/`。脚本 sourcePath 只能是工作区相对路径；拒绝路径穿越、绝对子路径、符号链接与硬链接文件。源上限 8 MiB。不要扫描其他目录寻找个人材料。工作区不能同时由不可信进程修改（校验/open 竞态并未完全消除）。

`profile.put` 接受 profileId（默认 default）、sourcePath、profile 及可选 extractedText。profile 为结构化对象，可含 skills/cities/minSalary/requiredTerms/excludedCompanies/summary。文本提取不会自动生成技能或资历，Agent 必须以原文和用户目标核实。只有求职目标、没有来源文件时，不伪造简历文件来创建档案。

- txt/md：默认严格 UTF-8 提取。
- json：默认解析后确定性序列化，不自动理解其 schema。
- pdf/docx：只归档原文件；必需真实的 extractedText。先用获授权且确实可用的提取工具处理，检查非空、乱码、页序/表格和关键经历。工具缺失或扫描件无法提取时暂停并请用户提供可读文本，不能将占位文本当解析结果。
- 手动提供 extractedText 在数据库标记 `caller_supplied_unverified`；保留实际提取方式/来源的私有审计记录，不声称脚本验证了文本与源的一致性。不得将私有文件上传到外部解析服务而不另行获得授权。

源文件复制到 `<data-root>/archives/<version-id>.<ext>`，保存源哈希；profiles.body 存不可变版本、逻辑 ID、结构化字段、源/归档路径、fileHash、extractedText 和 extraction。profile.list 不返回正文；profile.get 只有显式 includeText:true 才返回正文，避免无必要读取。归档先于 DB 事务，失败尝试清理；崩溃可能遗留未引用归档，不保证自动清理。

## 筛选与评分

没有简历也可 `jobs.filter {"criteria":{"cities":["上海"],"minSalary":20000}}`。criteria 复用 profile 的字段校验（skills/cities/minSalary/requiredTerms/excludedCompanies/summary），但 skills/summary 不参与硬筛选；不创建档案或评估。jobs.filter 必须且只能提供 criteria、profileVersion 之一；match.rank 仍要求真实 profileVersion，不接受 criteria。两命令均可传 jobIds；省略处理所有已批准岗位，空数组返回空结果。

filter 检查完整公司名排除（非子串）、城市、salaryMax 是否达到 minSalary、描述 requiredTerms（非标题）、身份未知；缺受约束字段为 needs_review，明确不符为 reject。城市比较取 · 前首段、去末尾一个“市”，不改存储原值；区/县后缀或空首段不能确认城市，不推断归属。无后缀地名仍可能歧义，不把字符串规则当行政区划校验。薪资判断只是范围有交集，不保证最低报价满足目标。用户要求最低报价达标时另核验 salaryMin，未知保留待核实，不能将默认结果当达标。

rank 是大小写不敏感的词面包含匹配：岗位标题/描述/skills 中命中的档案技能占比，空技能分数为零且标未知。按 pass、needs_review、reject，再分数排序；证据标字段。每次 rank 新增 assessments，不是假定语义匹配或真实性验证。Agent 可补充语义评论，但须与脚本分数分开标明。

## DB 与隐私边界

SQLite `<data-root>/state.sqlite` schema/user_version=1：stages（暂存与批准回执）、jobs（身份唯一）、profiles（不可变版本）、drafts（岗位/档案绑定版本）、assessments（规则评分）、policies（账号策略版本）、actions（状态/revision/幂等键）、attempts（每次尝试）、events（审计）。report 仅返回数量，不返回私有正文。

SQLite 和归档为明文，非加密保险库；没有删除 API、自动复杂迁移或备份服务。将整个私有 data 目录排除 Git 和 Skill resources，限制共享/同步。不要把简历、DB、参数 JSON 或含正文的输出写进临时快照或 skills 安装目录；快照退出 Run 即失效。变更/删除真实数据前另行说明风险并获授权。

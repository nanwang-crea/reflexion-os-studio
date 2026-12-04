# 安装、升级与验收

## 权威状态

安装与升级是否成功，只以正式工具回执及 skill_prepare 返回的版本、资源为准。工作区修改不会自动更新已安装 Skill；源码测试通过也不等于安装包测试通过。历史基线为项目级 job-agent v1.0.0，Node v22.21.1 / SQLite 3.50.4；这些不是未来运行环境保证。

## 正式入口

- 首次安装本地包：skill_preview_install(path=job-agent-skill, scope=project)，通过后同 path/scope 调 skill_install。已存在同 ID 不重复安装或改名。
- 更新本项目自有技能：先加载 skill-creator，skill_prepare 获取实际 expectedVersion；读取当前 SKILL.md、scripts 和 references 的完整内容，使用 skill_save(mode=update, expectedVersion=实际版本, scope=project, id=job-agent)。instructions 不含 frontmatter，资源提供真实全文。未提供的旧资源保留。
- 不手工改 Studio 内部数据库或注册目录，不用 Shell 复制规避保存审批。失败/取消则保留源码并明确报告已安装版未更新。

## 包内容与数据分离

只分发 SKILL.md、scripts/cli.mjs、scripts/core.mjs、scripts/jobpilot.mjs、scripts/bosshunter.mjs 和 references 下的运行、动作、平台、安装说明。测试与设计文档留工程目录；不打包任何真实 data、简历、SQLite、输入 JSON、日志或凭据。运行数据始终在私有工作区，不能写 Run 快照。

## 验收

1. 源码运行合成 tests/kernel.test.mjs，检查退出码及通过数量；测试不得访问实站或真实简历。
2. 正式保存成功后重新 skill_prepare，比较安装资源与源码的内容/哈希，不能只比较文件名。Run 快照不能跨 Run 复用。
3. 用返回的 nodeExecutable 和 directory 运行快照 CLI help，检查 jobs.filter 的 criteria/profileVersion 二选一契约。
4. 在工作区独立验证目录 data/job-agent-install-check 下运行 doctor（显式 --workspace、--data-root，空 JSON 输入），检查 ok、offline、schemaVersion 和真实运行时版本。
5. 验证代表性错误输入，例如 doctor 未知字段应返回 INPUT/退出码 2。可对独立空库调用 jobs.filter criteria 检查正常路径；不伪造简历。
6. 报告实际版本、测试结果和未验证项。真实登录/搜索/发送/上传必须另有可观察实站证据；离线通过不声称实站成功。

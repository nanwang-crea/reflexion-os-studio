# 对外动作：审核、执行与恢复

默认不执行本页流程。用户要求“找工作/整理岗位”不等于授权联系招聘者。脚本是离线账本，不点击、不发送、不上传；浏览器工具审批和用户许可始终独立。网页按钮“立即沟通”可能立即产生外部效果，不能以“只是打开页面”为由跳过动作记录。

## 执行前核验

收件人优先使用平台稳定 ID。URL 后备身份规范化主机与默认端口，但保留所有查询参数；含 fragment（包括空 #）拒绝，必须改用已核实的稳定 ID。URL 与 ID 不自动关联，不同查询也不自动判为同一人。历史 fragment URL 可能导致保守拒绝，不能删除账本来规避。

新动作绑定 business-v1 业务快照，不因采集时间、来源引用或审批元数据变化失效；公司、标题、联系人等业务内容变化仍阻止 begin/retry。旧版动作继续校验旧完整快照，不自动迁移。SQLite BUSY 返回 retryable:true 只表示本地存储锁竞争，绝不表示可以重放网站发送。

1. 读取最新岗位页/联系人页，确认账号、公司、职位和接收方真实平台 ID/URL。targetIdentity 不可仅用昵称，不把 job.identityVerified（仅说明有 ID/URL）误作接收方已验证。找不到稳定接收方身份即停止。
2. 确认具体 kind：open_conversation、send_text、send_resume 三者分别批准、记录与核验。展示目标及精确内容/文件版本，确认用户明确授权，不扩大范围。
3. 文本先 draft.save，随后 draft.get 读取完整不可变文本、版本、contentHash，核对内容与档案真实性；简历先 profile.get 元数据，核对正确版本、归档路径、fileHash，按必要范围检查实际材料。不得用别的草稿/简历替换批准材料。
4. policy.put 建立明确 accountScope 本地别名（不是密码）、dailyLimit、timezone（如 Asia/Shanghai）、cooldownSeconds。数值应来自批准范围，不能设很大值逃避限额。

## prepare → begin → resolve

- `action.prepare` 输入 accountScope、jobId、targetIdentity、kind、稳定 idempotencyKey、authorized:true、identityConfirmed:true、approvalRef。send_text 仅传 draftId，send_resume 仅传 profileVersion，open_conversation 不传材料字段。approvalRef 指向真实用户/Studio 审批依据，不编造批准。准备阶段绑定岗位快照、内容/文件哈希，预留限额，返回 action ID 与 revision=0；同账号/key 只允许完全相同意图重放。
- 在实际可能产生外部效果的 UI 操作**之前**，以当前 revision 调 `action.begin`；它检查 prepared 状态、岗位快照及简历哈希，并先创建 attempt 再转 executing。必须得到成功结果后才操作 UI。拒绝/失败则不发送。begin 的响应丢失时先 action.get，不直接重放外部动作。
- 在最新可见页面核对目标及已批准内容后执行受限浏览器操作。不得把多个有副作用动作无核验地批量执行；不使用任意脚本、CDP 或未提供的 upload API。当前工具不能上传文件时明确交接用户，不伪称上传。若用户接管可能产生发送效果，同样先记录 begin，再让用户操作并读取回执；无法观察核验则 unknown。
- 操作后重新 browser_read 或允许的截图观察：核对当前收件方、会话、正文/附件及平台回执，不能只看点击成功。用最新 revision 调 `action.resolve` 并提供非空 evidence（具体可观察结果与来源，不录入无关个人信息）。
  - `confirmed`：明确且与此对象/内容对应的成功证据。
  - `failed`：有明确证据表明**未产生外部效果**，必须 `noEffectConfirmed:true`。报错/超时本身不够。
  - `unknown`：页面超时、失联、回执不明确、可能已发等任何不能排除效果的情形。

每次转移增加 revision；用 action.get 获取当前状态和 attempts，禁止猜 revision。先成功 begin 后未操作但取消了工具审批，也应根据真实可核验证据 resolve failed/noEffectConfirmed，而不是给 executing 调 cancel。action.cancel 仅适用于 prepared。

## 中断恢复（不得自动重发）

1. `recovery.list {}` 先只读列出 prepared/executing/unknown。确认没有其他 Agent/执行器仍在操作同一动作；不能因为会话暂时无响应就判死。
2. **仅在确认无活跃执行者后**用 `recovery.list {"recoverExecuting":true}`，它会将整个数据目录所有 executing 转 unknown，并标记中断尝试；不要在其他执行器仍工作时调用。
3. prepared：重新检查目标、批准内容和授权是否仍有效，才能 begin；用户放弃时 cancel。中断不会自动续发。
4. unknown：进入平台历史/会话对账并核对对象及内容，确认已发生则 resolve confirmed；确认完全无效果才 resolve failed 且 noEffectConfirmed:true。无充分证据则继续 unknown 并交用户复核，不能凭“没看见”断定没发送。
5. failed：若仍需执行，重新获得授权引用，再 action.retry（当前 revision、authorized:true、approvalRef），它检查最新限额/冷却，转 prepared；随后重新 begin。unknown 不允许 retry/begin，confirmed 不允许重发。

同账号/target/kind 的 prepared、executing、unknown 和 confirmed 阻止重复动作，即使更换岗位、内容或幂等键也不能规避。每次 attempt（包含 failed）消耗当天限额；prepared 预留及跨日未决动作仍占容量，按 policy 时区计算。遇冲突解释原因，不删除记录/换账号别名/新建 DB 逃避限制。

## 可承诺与不可承诺

账本有事务、revision、内容绑定和去重，但无法使外部平台与本地数据库形成同一事务。网站真实 exactly-once、实际收件、平台最终投递成功均不能由脚本独自保证。动作证据可能含个人信息，应仅存必要信息在私有工作区；最终报告明确区分准备、尝试、confirmed、failed、unknown 和未执行。

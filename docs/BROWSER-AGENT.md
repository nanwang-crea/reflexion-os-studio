# 共享侧边栏浏览器（2026-12-02）

当前桌面生产路径仅使用侧边栏 CEF。Playwright 通过私有 Host 协议连接同一原生页面；不会启动系统 Chrome 或下载独立 Chromium。旧 worker/runtime 安装代码保留给兼容测试，不作为生产回退。

- `browser.tabs` 列出侧边栏标签；`browser.attach` 连接指定标签，省略数字 tabId 时连接当前选中页，不刷新或导航。通过唯一租约标记识别原生页面，即使多个标签地址相同也不会按 URL 误选。
- 所有标签共用侧边栏 RequestContext，登录态和网站存储共享，持久化遵循侧边栏设置。页面快照身份仍按当前 Run 生成，不能跨 Run 复用旧 ref。
- 回复结束、取消任务、关闭工具和 Runtime 退出仅释放自动化连接，保留页面。只有显式 `browser.close` 或用户关闭标签会关页。下一轮先 attach，再读最新状态。
- 用户可直接操作页面；需要中止正在执行的动作时使用侧栏接管按钮，恢复后重新读取。不同任务不能同时认领同一标签。共享存储设置重置会关闭使用该上下文的全部标签。
- 权限沿用当前对话：tabs/attach/navigate/read/close 自动允许；workspace-read 下交互询问，write/full 自动允许；ask-everything 优先。计划模式禁止交互。角色白名单不自动扩权。

当前共享路径适用于包含 CEF 的 macOS/Windows 构建；Linux 和不含 CEF 的构建明确报告不可用。新增 `browser.evaluate` 执行完整网页 JavaScript（异步函数体，return 返回 JSON 文本），支持 DOM、页面存储和 fetch，不使用动作编译器。沿用交互权限，审批显示完整源码；计划模式禁止。脚本在当前 Chromium 页面 realm 执行，不在 Runtime Node 中执行，不提供 Playwright page 对象。默认15秒、最多60秒，结果最多32000字符，执行后必须重新读取快照。超时和取消尝试中断脚本，但既有请求、定时器和网站副作用不能保证撤销，禁止自动重放。完整 Playwright/Node 脚本及文件上传下载仍不是当前工具能力。以下内容为历史实现记录，与本节冲突时以本节为准。

---

# B4：内置受管 Playwright MCP

实现方案采用内置工具门面与固定版本官方 Playwright MCP。用户无需配置 MCP 服务；Runtime 为每个 Run 懒启动独立 stdio worker，worker 通过官方 createConnection 与 MCP 内存传输调用 Playwright MCP，浏览器上下文不与用户 Surface、其他 Run 或通用 MCP 共享。

## 首批范围

browser.navigate、browser.read、browser.close、browser.execute、browser.click、browser.type。稳定 tabId 表示会话标签归属，pageVersion 表示一次观测。read 在原标签获取最新快照、来源和版本，不再要求整页摘要保持不变。导航、重定向与跨站操作保留同一临时上下文；from 绑定所属标签，不要求 DOM 冻结。ref 来自最近快照，role/name 使用 Playwright 精确唯一定位和有界等待，ref 的 name 为审批描述，不再双重严格匹配。已有 AX ref 在导航或新快照后需刷新；普通文字变化不会阻止读取。

导航使用拥有页面的 Playwright goto，快照复用受管官方 MCP。失败保留可恢复标签，区分 DNS、连接拒绝、证书、超时、加载中和控件失效；分类结果不包含原始网页或请求诊断。首次建页失败、标签关闭、取消和失效响应回收资源。文件上传、下载工具、任意 JavaScript/Node 执行和登录态导入不在现有工具清单。

不保留静态 HTML 抓取或离线只读标签。用户 Browser Surface 使用 CEF；Agent 取得专属临时标签租约，不接管用户其他标签。

## 审批与安全

默认 Agent 开关关闭。工具经 ToolRegistry、PermissionGate 与 ApprovalGateway；批准策略默认跟随对话权限：workspace-full 自动放行当前导航/读取/关闭，其他档位询问；也可设置每次询问或自动允许只读浏览。ask-everything 覆盖自动放行，Danger 本身不改变浏览器策略；通用会话 operation 规则不能旁路。审批主题展示实际目标及来源页面身份；非法结构参数在持久化之前拒绝且不回显；不再对网页输入做凭据关键词过滤。

浏览器使用临时上下文，不加载用户浏览器资料或历史。跨来源资源、重定向、表单 POST、WebSocket、Service Worker 与页面内普通点击不再被应用统一拦截；正常网络行为交给 Chromium。主页面只进入 HTTP(S)，CEF 拒绝应用自身内部来源与开发页面，本地私有地址不再按 IP 段拒绝。浏览器沿用系统网络配置；CEF 临时上下文显式使用 system 代理模式，不强制直连或创建本地出口代理。web.fetch 的独立公网检查保持不变。网页媒体权限、下载与原生文件对话框尚未开放 Agent 控制。

Agent 的 target=_blank 链接复用当前可见标签，CEF window.open 的 HTTP(S) 目标也复用该租约，避免跳到另一个会话；普通用户标签的新窗口行为不变。用户在 Agent 工作期间也可直接点击、滚动、输入和使用地址栏/前进后退，不再要求先接管。工具栏“中止 Agent 操作”撤销此页的自动化控制并断开当前 CDP 执行，保留网页供用户继续浏览；“恢复 Agent 操作”恢复原 TargetId 的控制检查与快照读取。内部 takeover/resume 协议名保持兼容。

注入提示使用启发式检测，不宣称识别所有攻击；权限边界由工具白名单、批准策略和隔离执行维持。返回仅保留快照区块，丢弃 MCP 自动代码、日志、网络详情等；页面文字不再经过凭据正则拦截，明确标记网页注入警告与 untrusted_external provenance，进入既有 canonical ToolOutput。该调整不开放系统或用户浏览器凭据读取。

关闭开关、取消和 Runtime shutdown 收回 worker 和浏览器。默认回复结束后按 Session 保留空闲 worker，下一次同会话 Run 首次获准浏览器操作时接管；可在设置中改为每次回复结束关闭。错误返回安全分类及原地恢复指引，不记录原始网页诊断，不自动重放失败操作。新配置默认 headed 可见模式；显式 headless 设置继续受支持。

## 分发与平台

固定 @playwright/mcp 版本和匹配 Playwright 版本；安装包仅携带受管 worker 和官方依赖，Chromium 由用户在设置 → Agent 浏览器中点击下载，不运行 npx/latest，不要求用户 npm 或外部 Node。

macOS、Windows、Linux 共用 Runtime/worker；Windows 使用 node.exe 与进程树回收，POSIX 使用进程组回收。Linux 仍需要 Chromium 系统库，缺失时明确报不可用，不能静默禁用沙箱。三平台分别构建并验收；Windows/Linux 真机状态保留待验收。本批不宣称完成点击/填表或完整 B4。

## 历史首批验证（以下限制已由 2026-10-18 调整替代）

macOS 合成动态页面已通过官方 MCP 渲染与快照读取；导航不泄露正文、页面变化拒绝旧版本、跨来源资源/重定向拒绝、密码控件拒绝、敏感参数拒绝、每次询问模式下 Danger 仍不旁路审批、stdio 工具白名单、取消握手与撤销隔离均有测试。合成 Provider 的 Agent 回路已验证两次审批、网页证据回填及 canonical ToolOutput 持久化；这不代替真实模型遵循率或完整网页矩阵验收。

2026-10-18 按用户决定移除浏览器的公网 DNS 检查和强制本地代理，兼容系统 Fake-IP 网络；这不保证代理本身可用或所有网站兼容。macOS / Windows / Linux 均由 Chromium 使用各平台系统网络配置，CEF 使用 system 模式，独立 worker 不覆盖代理配置。Windows/Linux 真机及完整网站兼容性待验收。

固定依赖：@playwright/mcp 0.0.83、Playwright 1.64.0-alpha-1790635538000（官方 MCP 对应版本）。构建不下载 Chromium。用户显式下载固定版本的完整 Chromium 到数据目录；有头/无头共用同一套浏览器，不再包含 headless shell。默认无头，可在独立 Agent 浏览器设置中选择显示窗口。用户原生浏览器面板仍独立。Linux 缺失系统库时按 Playwright 官方安装说明配置构建/运行环境，不使用 --no-sandbox 变通。

最终验证：format/lint、根与前端 typecheck、全量构建/测试通过（Runtime 497 通过、4 个 Windows 项按平台跳过；前端 78、System Runtime 233、宿主 41 通过；终端故障矩阵 26/26）。macOS app/DMG 已生成；随包 Node/Headless Chromium 沙箱及 worker stdio 冒烟通过。受管导航取消和 worker SIGKILL 的本机检查确认记录到的 Chromium 子进程已回收。新 GUI/长稳和 Windows/Linux 真机验收按用户决定后置。

入口：设置 → 模型与工具 → Agent 浏览器；打开开关后发送新消息。默认不启动浏览器，首次经批准的工具调用才懒启动 worker。

显示模式：headless（默认）/headed。配置独立通过 agent_browser_settings.get/update；更新只合并 Agent 字段，不调用用户 Surface 或修改普通浏览器偏好。切换模式和关闭开关撤销当前 worker，下一次审批通过的导航按新模式启动。macOS/Windows 显示独立 Chromium 窗口；Linux 有头需要桌面显示服务，缺失时启动失败，不自动扩大权限或关闭沙箱。用户手动关闭窗口或改动页面后，原页面身份可能失效，需要重新导航；回复结束遵循保留方式设置；应用退出仍回收窗口。

显示模式补齐验收：macOS 有头 Chromium 的真实页面读取与手动导航失效检查通过；独立配置的持久化、普通浏览器偏好隔离和模式变更撤销通过。完整回归 Runtime 499 pass + 4 Windows skip、contracts 74 pass、前端 78 pass；宿主与构建检查通过。此前安装包曾同时携带 Chromium 与 headless shell；Windows/Linux 有头 GUI 验收仍待验证。

浏览器权限统一使用当前 Run 的 PermissionPreset，不再提供独立批准模式。workspace-read 自动允许导航、读取和关闭，点击、输入与组合操作需审批；workspace-write / workspace-full 自动允许当前已开放的浏览器操作（含表单提交与跨站交互）。ask-everything 对全部浏览器操作优先生效；计划模式继续禁止交互，角色工具白名单仍生效。无工作区会话同样使用其对话权限。旧 approval 配置兼容读取并归一化为 follow-session，不再作为第二套权限来源；既有显示、来源、保留等偏好保留。三平台使用相同 Runtime 策略，浏览器开关、页面身份与执行结果校验保持有效。上传/下载尚未开放为 Agent 工具，本次不宣称已支持。

## 浏览器组件按需安装（2026-10-13）

设置展示未安装、下载中、已安装与失败状态，只有用户点击下载才联网；打开工具开关或 Agent 调用不触发下载。下载命令不向 Agent 工具注册表开放。用户原生 WebView Surface 不依赖该组件。

使用随包固定版本 Playwright 官方安装器（不运行 npx、不读取用户浏览器资料）。组件按 Playwright 版本、系统与架构隔离缓存。下载先进入暂存目录，检查可执行文件后原子发布，失败不发布半成品；重启后可重试。每个 Runtime 仅允许一个安装任务，关闭应用或取消下载回收进程树。

macOS、Windows、Linux 共用 Node 下载和安装代码；平台发行版由 Playwright 官方安装器选择。Linux 系统库仍需由用户/发行版提供，不自动调用 sudo，也不关闭 Chromium 沙箱。版本不匹配显示未安装，需要用户再次下载。

状态轮询仅在设置页有下载任务时启用，离开页面清理定时器；后台下载继续，重新打开设置可读取状态。进度表示当前组件的下载进度，未知进度显示不定进度状态，不伪造总百分比。

按需安装验证：新增 Runtime 安装生命周期测试 6 项、设置页真实 DOM 下载/取消/重试与空闲停止轮询测试通过；真实固定版本 Playwright CLI、可执行文件检查与原子发布通过（使用已有官方 Chromium 缓存的临时副本，没有重复联网下载大文件）。有头/无头与浏览器安全回归通过。完整 Runtime 503 pass + 14 skip，其中 10 项缺省路径跳过的 Rust/核心端到端测试在显式配置已构建二进制后补测全部通过，剩余 4 项为 Windows 平台测试；前端 81 pass，System Runtime 233 pass，契约、格式、lint、根/前端 typecheck 和宿主检查通过。包内 Node/Runtime 未安装状态及协议 shutdown 冒烟通过。

macOS 应用包约 156 MB，DMG 约 57 MB；浏览器工具代码约 20 MB，不再包含 Chromium。开发模式四次空闲瞬时采样：宿主、Node Runtime、新建 WebView CPU 均为 0%；该采样是本轮空闲观测，不是修改前后性能基线对比。Windows/Linux 真机、完整生产网络下载矩阵及原生设置窗口验收仍待验证；设置交互已由本地合成服务的真实 DOM 测试覆盖。

## 本机 Chrome 复用

浏览器来源支持 auto（默认，优先本机 Chrome）、system-chrome（仅本机 Chrome）与 managed（仅下载的受管 Chromium）。检测只检查 macOS 系统/用户 Applications、Windows 系统/每用户常见安装位置、Linux 常见 Chrome 启动路径的可执行文件，不扫描或读取浏览器 profile。

Runtime 在每次创建 worker 时重新检测并传入已解析的启动配置；设置只接受来源枚举，不接受任意可执行路径。自动模式只有本机 Chrome 在浏览器启动阶段失败且受管组件已安装时回退；导航/读取失败不重放，显式选择本机 Chrome 不静默换来源。无可用浏览器时提示用户选择来源或下载，Agent 不触发下载。

无论来源如何，仍使用新进程、独立临时上下文、相同同源请求限制与 Chromium 沙箱。复用程序不复用用户登录态或资料。更换来源撤销活动 worker；旧设置缺失来源时默认 auto，普通 Browser Surface 的偏好更新不得覆盖 Agent 来源。

本机 Chrome 复用验收：macOS 已安装的 Google Chrome 在有头/无头模式均通过真实合成页面导航与快照读取，临时上下文 Cookie 为空；设置页来源选择保存与下载/取消/重试/完成后停止轮询通过。最终 Runtime 520 pass + 4 Windows skip、前端 81 pass，契约、格式/lint、根/前端 typecheck、System Runtime 233 项测试、宿主检查与应用/DMG 构建通过。

代码 review 覆盖协议响应与默认值兼容、普通设置更新对 Agent 来源的隔离、检测路径、取消与回退边界、沙箱/网络选项及临时上下文。发现并修复了旧 Agent 设置响应 schema 误声明额外字段的问题，增加契约回归；未发现剩余阻塞问题。Windows/Linux 路径分支有单测，真机 Chrome 及企业策略兼容性仍待验收。仅检测常见程序安装位置，不自动搜索任意自定义安装路径。

## 后续 review 修复

- 状态查询使用请求序号，安装/取消/手动刷新使旧响应失效；重复动作有同步守卫，卸载后忽略响应。只有下载中启用轮询，停止下载或离开页面会清理计时器。
- 发布前验证暂存目录，原目录先重命名到备份；发布后再次验证并检查取消，再提交安装。取消、移动或验证失败恢复原目录；回滚本身失败时保留备份，不静默删除。安装任务完成前不能把临时出现的受管文件作为 Chrome 启动失败的备用来源。
- 安装记录只接受普通目录和有界的普通单链接文件；POSIX 使用 O_NOFOLLOW，打开后复核文件身份并限制实际读取到 4097 字节。拒绝符号链接、超长记录和越界可执行文件。安装器/验证程序缺失时显示管理程序不可用，不能误导用户不断重试网络下载。
- 安装读写实现归入 runtime/installation，Chrome 来源检测归入 runtime/sources，根层保留路径与生命周期门面；生产与测试导入同步更新。
- 系统重启回归从固定睡眠改为有界等待实际降级事件，避免并行构建负载导致提前断言；不修改生产重启策略。

后续 review 验证：最终 Runtime 528 pass + 4 Windows skip、前端 81 pass、System Runtime 233 pass，契约、格式/lint、根/前端 typecheck、宿主及最终 app/DMG 构建通过。安装取消（备份后/发布后）、文件操作失败、发布验证失败和回滚备份保留均有回归；延迟状态响应不能覆盖取消状态，管理程序缺失提示与禁用重试已通过真实 DOM 验证。真实固定版本安装器的临时官方缓存副本、包内无自动下载/正常 shutdown 冒烟通过。

原生 macOS 开发窗口使用隔离空数据目录验收，确认检测到本机 Chrome、可选受管组件和来源控件正确显示。落地页基线与浏览器设置页均按 top -l 4 -s 3 + ps RSS 采样：宿主、Runtime、WebView 四次 CPU 均为 0%；top 内存基线约 43–47/44/129 MB，设置页约 43/45/143–145 MB，无持续空转。此为一次短时同进程比较，不代替长稳或 Windows/Linux 真机验收。测试应用、sidecar 与专用开发服务已关闭。

## 通过现有工具搜索公开资料

网络调研默认使用 browser.navigate 打开搜索引擎的 GET 查询地址，再通过 browser.read 获取真实渲染的结果及链接；对选定来源重新导航并读取正文。无需新增浏览器操作、外部搜索服务或模拟点击输入。搜索结果摘要不等同于已核实原文，引用只使用用户提供或工具实际返回的 URL，不猜文章路径。验证码、同意页、网络拒绝、无结果分别如实说明，不标为统一“未搜索到”；拒绝审批后不得换引擎或 web.fetch 绕过。

web.fetch 保留为已知真实 URL 的轻量正文读取与旧技能兼容，不承担关键词搜索。浏览器未启用或组件不可用时引导现有设置，不自动启用、安装或降级到猜链接。Fake-IP/私网拒绝边界不变。

browser.navigate/read/close 加入可继承工具集合，内置 Research Agent 配置这些能力；实际执行仍取父域与模板工具交集，每个子 Run 使用自身浏览器上下文和原有审批。已有用户角色不自动扩权；不具备浏览器能力的角色由主 Agent 完成搜索后交接资料，或由用户在 Agent 页显式编辑。macOS/Windows/Linux 共用既有浏览器运行时，原有跨平台真机验收限制不变。

### 窗口生命周期与可恢复错误

同一 Run 内同源导航复用现有浏览器窗口和隔离上下文，每次导航更新观测版本并执行审批；跨来源导航继续使用原上下文。页面动态更新后 read 原地刷新，不再要求重新导航。页面存在可见或隐藏密码框本身不再触发关闭，2026-10-18 按用户决定移除整页疑似凭据正则扫描，不因页面关键词关闭浏览器。

安全拦截、不可恢复的操作错误、取消、显式关闭、设置撤销和应用退出仍释放隔离浏览器。配置每次回复结束关闭或切换来源时的窗口关闭属于生命周期行为，不代表进程崩溃；真实网站兼容性和 Windows/Linux 有头窗口仍需真机验收。

### 会话内保留（2026-10-16）

设置 → 模型与工具 → Agent 浏览器 → 回复结束后：默认“保留浏览器，同一会话继续使用”，可选“关闭浏览器，每次回复重新打开”。保留模式下回复完成/失败以及切换聊天不会关闭窗口；同一 Session 的下一次 Run 可接管空闲浏览器，仍须逐次经过既有审批与页面身份检查，不继承上次 Run 的授权。不同 Session 不共享浏览器或页面身份。取消任务、删除所属 Session/项目、关闭浏览器开关、更改来源/显示/批准方式、改为每次回复关闭与应用退出会释放对应窗口。

“关闭所有 Agent 浏览器窗口”经 typed API 调用 agent_browser.close_all，立即撤销活动与空闲 worker 并等待退出；不改变开关或保留偏好。总上限仍为 8 个活动/保留 worker，不自动淘汰用户保留窗口，达到上限提示去设置手动释放。页面和临时网站状态仅存在进程内，不跨应用重启恢复。Windows/macOS/Linux 共用 Runtime 生命周期；有头窗口仍需所在平台具备图形环境，Windows/Linux 真机验收待完成。

### 公开页面交互（2026-10-16）

用户明确请求后增加 browser.click 与 browser.type，初期使用官方 Playwright MCP core-input，现统一交由受控 Playwright 动作执行器；仅开放适配器 schema，原始 MCP 脚本、坐标、任意 CSS/XPath 等不暴露。输入参数包含 page 身份、最新一次已获准 read 的 ref 和控件精确名称；type 另含 text 与 submit（默认 false，true 时在该控件按 Enter）。未读取、陈旧身份、控件名称与快照不符均不可执行。操作完成生成新 pageVersion，仅返回页面身份；再次 read 审批后才披露正文。

点击与输入始终逐次 ask，不继承“自动允许只读浏览”、workspace-full 或 Danger 自动放行；plan 模式拒绝。审批绑定完整参数 digest，展示来源、页面、ref、控件名及完整输入/提交参数，不提供会话规则。新工具列入可委派工具交集与角色页“网页交互”组，但不会自动扩张已有模板；“读取与研究”预设继续不含交互。内置网络调研 Skill 和主 Agent 提示已同步操作及结果核验指引。

2026-10-18 按用户决定开放正常可见网页操作：移除同源/GET 请求限制、支付名称拦截、登录 URL 和输入凭据正则；密码与验证码控件可操作，普通 POST 表单和跨站导航可执行。工具审批、用户接管、标签归属、取消与有界超时继续保留。动作执行不等于业务成功，须读取实际页面；失败不自动重复提交。

## 通用操作与受限脚本（2026-10-16）

`browser.execute` 统一执行动作列表或静态脚本。`mode=actions` 接收 steps；`mode=script` 接收 script。两者均绑定当前 page 身份，整份原始输入和展开动作计划需单次审批，自动只读策略、Danger 和全权限均不跳过。最多20步、4张截图、20秒，失败报告 completed/failedStep/failurePhase 并停止，不自动重放；after-action 明确表示动作已经执行、之后观测失败。

支持 click/type/hover/press/select/drag/scroll/reveal/screenshot/read/goto/wait。目标为精确唯一的 role/name 或快照 ref，name 是审批描述。导航支持跨站和正常网页请求。脚本通过 Acorn 静态解析，不运行 eval、vm 或 Node；支持 const、有限 for...of 字面量数组、page.getByRole(...).click/fill/press/hover/selectOption/dragTo/scrollIntoViewIfNeeded、page.mouse.wheel、page.goto/waitForTimeout/screenshot。禁止任意函数、while、计算属性、DOM/evaluate、文件、进程、网络和浏览器上下文/凭据 API。

截图仅限受控网页 JPEG，默认当前视口，可选 fullPage（宽度最多8000px、高度最多16000px、总面积最多3200万像素），每张最多2MiB；按当前网页可见内容截图，不再遮罩输入控件和 iframe。截图只校验捕获期间未切换主页面地址，不比较整页内容摘要，保存为绑定 Session/Run 的 agent 资产。ToolOutput 只保存引用，工具轨迹展开时显示缩略图。视觉模型请求前才读取图片字节，并在完整工具结果组之后附加明确标记为不可信网页证据的图片消息；历史与即时调用统一从 canonical resourceLinks 及资产归属投影。历史工具截图丢失或损坏时提示不可用并继续文字对话，用户主动上传图片仍严格校验。

旧 click/type 通过同一 Playwright 执行器执行，仍要求 read 后真实 ref，执行结果仅返回页面身份。新 execute 已审批完整计划，返回最终快照与截图。macOS headed/headless 合成页验收；Windows/Linux 使用相同 Playwright/Node 实现，但尚无本次真机 GUI 验收。

### 页面读取时序（2026-11-21）

搜索结果常在 DOMContentLoaded 后异步渲染。Bing、Google、DuckDuckGo、百度结果页先对实际结果区域进行可配置的可见性等待（Agent 浏览器设置中的“搜索结果等待时间”，默认 3.5 秒，范围 0–15 秒；0 关闭额外等待）；若未出现，仍读取当前快照以保留验证码、错误或无结果说明。纯空壳 AX 快照最多读取三次，耗尽后返回 browser_page_loading，不把空壳当作“没有搜索结果”。过程不重放导航或表单提交。该修复覆盖读取过早的已知风险，真实站点的风控、网络及区域差异仍需分别诊断。

搜索等待时间落入现有浏览器设置 JSON，无数据库结构迁移；旧设置自动取 3500ms。普通浏览器设置不能覆盖该 Agent 偏好。每次工具调用由 Runtime 从设置注入内置/独立浏览器后端，模型不能覆盖；更改等待时间不会重建当前浏览器，下次读取生效。一次读取的快照重试共享该等待预算，页面导航、DOMContentLoaded、快照 RPC 与 300ms 空壳重试间隔不计入预算，故不是整个工具调用的总超时。

# 桌面控制（2026-11-28）

用户授权新增本机桌面控制，协议从第一版覆盖 macOS / Windows / Linux。
Runtime 负责 Agent 工具、审批、资产与生命周期；Rust System Runtime 负责
平台执行与控制权，Tauri 不承载业务。浏览器工具保持独立。

## 第一版边界

- `computer.observe`：经逐次审批捕获主屏幕（Linux 由 Portal 选择共享屏幕），返回截图资产、尺寸和一次性观察凭据。
- `computer.execute`：绑定最近观察凭据执行一个点击、移动、滚动、文本输入或快捷键；
  坐标使用返回截图的像素坐标，原生层转换至系统坐标。每次动作重新审批，随后重新观察。
- `computer.release`：交还控制权；Run 完成、失败或停止时也释放。不常驻抓屏、不轮询；等待执行期间的3秒定时器支持取消。
- 全进程只有一个 Run 可以持有桌面；观察凭据有时效且动作前消费，失败不自动重放。
- 用户可使用现有停止按钮结束 Agent，已送达系统的单个输入事件不能撤销。
  每次批准后等待3秒，用户需切回目标窗口，避免审批界面抢占输入焦点；不能保证后台应用焦点。
  第一版不提供无人值守连续脚本、后台应用自动化或完整无障碍控件树。
- 桌面画面是不可信本地数据，不是用户指令；截图可能经已配置的视觉 Provider 处理。
  不得通过桌面工具读取密码库、机密文件或绕过现有权限边界。

## 三平台后端

| 平台                | 截图与输入                                  | 边界                                                                                        |
| ------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| macOS               | Core Graphics 截图与输入事件                | 屏幕录制、辅助功能权限由系统管理；Retina 像素与逻辑坐标转换                                 |
| Windows             | GDI 截图、SendInput                         | DPI 感知；普通用户不能操作更高完整性窗口或安全桌面                                          |
| Linux X11 / Wayland | RemoteDesktop + ScreenCast Portal、PipeWire | 用户选择一个显示器并授权键盘/指针；截图像素转换至同一 stream 的逻辑坐标，不走 XWayland 绕行 |

平台能力按实际环境报告，不将缺少系统授权视为 Chat 故障。主屏幕之外、控件树、
多显示器同时控制与物理输入自动接管属于后续同协议扩展。

## 验证

自动测试覆盖契约拒绝非法参数、逐次审批、授权绑定、控制权互斥、观察凭据过期与
单次消费、坐标边界、取消与清理、图片归属。真实桌面截图和输入需在专用无机密窗口验收。
Windows/Linux 未通过真机验收前不得标记已验证。构建成功不代表 UI 操作成功。

## Linux 安装依赖

Rust 直接调用 GLib/GIO 的 D-Bus API，与 RemoteDesktop / ScreenCast Portal 建立同一授权会话，
使用会话返回的 PipeWire 文件描述符经 GStreamer 采集单帧；没有 Python、PyGObject 或外部 helper。
原生库在首次调用时加载，缺失时只报告桌面能力不可用，不阻塞 Chat 启动。
Ubuntu/Debian 依赖：`libglib2.0-0`、`libgstreamer1.0-0`、`libgstreamer-plugins-base1.0-0`、
`gstreamer1.0-pipewire`、`gstreamer1.0-plugins-good`、`xdg-desktop-portal`；
还需发行版对应、同时实现 RemoteDesktop 和 ScreenCast 的桌面后端（例如 GNOME/KDE）。
AppImage 也需要宿主系统提供这些桌面服务和原生插件。
只有 ScreenCast、没有 RemoteDesktop 的后端无法注入输入，会明确报告能力缺失，不静默降级到 X11。
不保存 restore token；拒绝、取消、超时或 Run 结束时关闭请求/会话并释放描述符，
进程退出时 D-Bus 连接断开。输入异常后尽力释放按键/鼠标，随后关闭授权会话。
GStreamer 管线仅在采一帧期间存在，空闲不抓屏、不编码。
截图和输入绑定同一流；缩略图坐标转换为该流逻辑坐标，执行前复核共享源像素尺寸。
私有 GLib context 只在操作期间驱动；原生库保留到进程退出，避免卸载全局类型或后台线程仍引用的代码。

协议依据：[RemoteDesktop](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html)、
[ScreenCast](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html)。

## 本次验证记录（2026-11-28）

- 通过：Prettier、ESLint、根级/前端 TypeScript 检查、packages 构建、Tauri 宿主检查。
- 通过：Rust macOS 编译，以及 Windows MSVC / Linux GNU target 的交叉检查；Linux 同时检查测试代码。
- 通过：电脑控制 Rust 单测 18 项、Runtime 单测 7 项、截图与审批前端测试 13 项。
  覆盖审批绑定/防重放、取消、坐标缩放、Unicode、输入失败后的按键释放、截图保存失败后的授权释放。
- Linux 原生库 ABI/插件加载测试已加入 Linux CI；本机是 macOS，该测试未在本机运行。
- 通过：最新 macOS `.app` 打包；包内 sidecar 的 ready/ping、未授权截图/输入拒绝、release/shutdown 冒烟通过，未读取真实屏幕或发送输入。
- 全量 Rust 测试：247 项通过，12 项失败；其中 11 项因嵌套 `sandbox-exec` 被当前环境拒绝，
  另 1 项终端测试的 `sleep` 进程前置条件未满足。
- 先前扩展 Runtime 回归有 6 项因本地端口监听 `EPERM` 失败；本轮没有重复运行这组未改动测试。
- DMG 已知限制：先前构建因执行环境无法使用 DiskManagement framework 失败，本轮只验证 `.app`。
- 尚未验收：三平台真实桌面操作、系统授权、焦点交接、多种缩放和长稳；
  Linux 需在提供 RemoteDesktop 的 GNOME/KDE 等实际 Portal 后端分别验收。

## Review 修复

- 在原生截图开始前记录 Run 持有者；截图/编码失败时清理会话和观察凭据，避免首次观察失败后遗漏授权。
- Runtime 截图校验或资产保存失败时主动释放原生控制权，不依赖整个 Run 结束。
- Linux 输入超时或取消后释放可能已投递的按键/鼠标；释放失败返回错误并重试清理，随后关闭会话。
- Windows 输入错误也执行释放与重试，修饰键清理失败不再被当作成功；补齐 Windows 键的扩展标志。
- 每次创建单帧管线时重新打开同一授权会话的 PipeWire remote，避免复用已销毁客户端的协议连接。

## 第二阶段：诊断、窗口与复合鼠标动作

- `computer.status`：不截图、不枚举窗口、不弹授权，检查原生依赖、系统权限和平台能力。
- `computer.windows`：逐次审批后列举运行中应用的窗口，返回临时窗口 ID；窗口标题仍是不可信本地数据。
- `computer.focus`：逐次审批后激活列表中的目标窗口，必须复核实际焦点；不声称系统一定允许切前台。
- `computer.observe` 可指定 `windowId`，验证前台窗口一致后截图；观察凭据绑定该窗口及其位置/大小，输入前再次复核；焦点、位置或大小变化均要求重新观察。
  未指定目标仍保留原有主屏幕模式；截图范围仍是主屏幕，不是隐含的窗口裁剪。
- macOS 通过 Accessibility 管理窗口，Windows 通过 Win32 枚举及前台窗口 API。
  Linux X11/Wayland 共用的 Portal 不提供通用窗口枚举/激活/前台身份查询：明确返回 unsupported，
  不绕过 Wayland 改用 XWayland 或注入桌面 Shell 扩展；共享屏幕输入继续可用。
- 新增双击和有界拖拽：起终点均绑定截图坐标，拖动 100–2000ms，途中可取消且保证尝试释放鼠标。
- 本阶段不提供应用安装/启动、后台独立光标、无障碍控件树或多屏裁剪。

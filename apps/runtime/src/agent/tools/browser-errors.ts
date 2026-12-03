/** Tool-facing descriptions contain no raw request URLs or credential values. */
export const browserFailureMessages: Record<string, string> = {
  browser_tab_busy:
    '该标签正由其他任务控制，请选择其他标签或等待当前任务结束。',
  browser_unavailable:
    '侧边栏浏览器自动化不可用，请检查当前桌面版本是否包含 CEF 组件。不会启动独立浏览器。',
  browser_navigation_timeout:
    '页面加载超时，浏览器已保留。先 browser.read 查看当前页面，再决定是否继续；不要自动重放提交。',
  browser_navigation_blocked:
    '导航被浏览器或应用内部来源边界阻止，浏览器已保留。请读取当前状态核对。',
  browser_network_dns_failed:
    '浏览器无法解析目标域名，页面已保留；请检查系统网络。',
  browser_network_connection_refused:
    '目标服务拒绝连接，页面已保留；请核对地址及服务状态。',
  browser_network_certificate:
    '目标 TLS/证书校验失败，页面已保留；不自动忽略证书错误。',
  browser_navigation_failed:
    '浏览器导航未完成，当前标签已保留。先读取实际页面，不将此结果解释成网站拒绝访问或搜索无结果。',
  browser_page_loading:
    '页面仍在跳转，当前标签已保留。可短暂等待后 browser.read，不必重新导航。',
  browser_page_unavailable:
    '当前标签尚无可读取的 HTTP(S) 页面，浏览器已保留；可继续导航。',
  browser_target_missing:
    '目标控件不存在或已更新。请 browser.read 刷新快照后重新定位，不必重新导航。',
  browser_target_ambiguous:
    '目标匹配多个控件。请读取最新快照并使用唯一的 ref 或精确 role/name。',
  browser_closed:
    '当前页面连接已失效，侧边栏标签可能仍在。先用 browser.tabs 核对并用 browser.attach 接回原标签；只有确认目标标签不存在时才重新打开。',
  browser_tab_connection_failed:
    '侧边栏仍有此标签，但自动化未能连接到网页。先用 browser.tabs 核对状态并用 browser.attach 重连；当前不能据此判断页面内容或登录状态。',
}

/** 这些错误在动作派发前返回；其它交互错误可能发生在提交之后。 */
export function browserActionMayHaveRun(code: string): boolean {
  return ![
    'browser_target_missing',
    'browser_target_ambiguous',
    'browser_page_stale',
    'browser_user_control',
    'browser_runtime_not_installed',
    'browser_disabled',
    'browser_interaction_denied',
    'browser_script_invalid',
    'browser_capacity',
    'browser_system_chrome_unavailable',
  ].includes(code)
}

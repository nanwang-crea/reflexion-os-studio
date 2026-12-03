import { useBrowserRuntime } from './useBrowserRuntime'
export function BrowserRuntimePanel(): React.JSX.Element {
  const { runtime, busy, error, act } = useBrowserRuntime()
  return (
    <section className="browser-settings-card" aria-label="浏览器组件">
      <h4>侧边栏浏览器</h4>
      <p className="hint">
        Agent 通过 Playwright
        控制侧边栏的同一页面，无需启动或下载独立浏览器。可随时在侧边栏接管或交还控制。
      </p>
      <p role="status">
        {!runtime
          ? '正在检查…'
          : runtime.state === 'installed'
            ? `${runtime.version} · 随应用更新`
            : '当前应用构建不支持侧边栏自动化，请使用包含 CEF 的桌面版本。'}
      </p>
      <button disabled={busy} onClick={() => void act()}>
        重新检查
      </button>
      {error && (
        <p role="alert" className="settings-error">
          {error}
        </p>
      )}
    </section>
  )
}

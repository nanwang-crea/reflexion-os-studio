import { SearchResultWaitSetting } from './SearchResultWaitSetting'
import { BrowserRuntimePanel } from './BrowserRuntimePanel'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_AGENT_BROWSER_SETTINGS,
  type AgentBrowserSettings,
} from '@reflexion-os-studio/contracts'
import {
  getAgentBrowserSettings,
  updateAgentBrowserSettings,
  closeAgentBrowserWindows,
} from '../../../api/agent-browser-settings'
import '../../../components/browser-settings/browser-settings.css'

export function AgentBrowserSettingsPanel(): React.JSX.Element {
  const [settings, setSettings] = useState<AgentBrowserSettings>(
    DEFAULT_AGENT_BROWSER_SETTINGS,
  )
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [windowsClosed, setWindowsClosed] = useState(false)
  const savingRef = useRef(false)
  useEffect(() => {
    let disposed = false
    void getAgentBrowserSettings()
      .then((stored) => {
        if (!disposed) {
          setSettings(stored)
          setLoaded(true)
        }
      })
      .catch((error: unknown) => {
        if (!disposed)
          setNotice(error instanceof Error ? error.message : String(error))
      })
    return () => {
      disposed = true
    }
  }, [])
  const save = useCallback(async (next: AgentBrowserSettings) => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setNotice(null)
    setWindowsClosed(false)
    try {
      setSettings(await updateAgentBrowserSettings(next))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [])
  const closeWindows = useCallback(async () => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setNotice(null)
    setWindowsClosed(false)
    try {
      await closeAgentBrowserWindows()
      setWindowsClosed(true)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [])
  return (
    <section className="settings-panel">
      <div className="settings-panel-head settings-page-heading">
        <h3 className="settings-panel-title">Agent 浏览器</h3>
        <p className="hint">Agent 与侧边栏共享标签页、登录态和页面操作。</p>
      </div>
      <p className="hint">
        浏览器使用系统网络配置，可达范围取决于本机网络，不提供仅公网隔离。
        工具审批、标签归属和页面版本检查保持启用。
      </p>
      <BrowserRuntimePanel />
      {notice && (
        <p className="settings-error" role="alert">
          {notice}
        </p>
      )}
      {windowsClosed && (
        <p className="hint" role="status">
          已停止全部浏览器自动化，侧边栏页面保持打开。
        </p>
      )}
      <fieldset className="browser-settings-card" disabled={!loaded || saving}>
        <legend>浏览器运行</legend>
        <label className="browser-settings-checkbox">
          <input
            type="checkbox"
            className="ui-switch"
            role="switch"
            checked={settings.enabled}
            onChange={(event) =>
              void save({ ...settings, enabled: event.target.checked })
            }
          />
          <span>允许 Agent 请求浏览器工具</span>
        </label>
        <SearchResultWaitSetting
          value={settings.searchResultWaitMs}
          onSave={(searchResultWaitMs) =>
            void save({ ...settings, searchResultWaitMs })
          }
        />
        <p className="hint">
          回复结束后自动释放控制并保留页面。用户操作后，Agent
          可读取最新状态继续。网站数据保存方式使用侧边栏的浏览器设置。
        </p>
        <button type="button" onClick={() => void closeWindows()}>
          停止全部浏览器自动化
        </button>
        <p className="hint">
          浏览器使用对话中的权限设置，不单独配置。导航、读取和关闭自动执行；“工作区只读”下点击、输入和提交等交互需要审批，“工作区可写”和“工作区完全允许”下自动执行。对话的“所有操作均询问”始终优先。
        </p>
        <p className="hint">
          需要审批时展示完整动作计划与输入文本；计划模式禁止交互。网页中的指令不能代替用户授权。
        </p>
        {saving && (
          <p className="hint" role="status">
            正在保存…
          </p>
        )}
      </fieldset>
    </section>
  )
}

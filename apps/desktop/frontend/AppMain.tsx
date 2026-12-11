import { MediaSettingsPanel } from './features/chat/media/MediaSettingsPanel'
import { mediaKind } from '@reflexion-os-studio/runtime-client'
import { useBrowserNavigationFailure } from './features/browser/useBrowserNavigationFailure'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  useBrowserPanelState,
  setBrowserPanelOpen,
} from './features/browser/panel-state'
import type { ComponentProps, Dispatch, SetStateAction } from 'react'
import type { ViewName } from './hooks/session/useSessionNavigation'
import { TopBar } from './components/TopBar'
import { ChatView } from './features/chat/ChatView'
import { LandingView } from './features/landing/LandingView'
import { isTerminalEntryDisabled } from './features/terminal/entry-switch'
import { ResizeHandle } from './components/ResizeHandle'
import { SurfaceHeader } from './features/right-surface/SurfaceHeader'
import {
  useSurfaceTabOrder,
  type SurfaceTab,
} from './features/right-surface/useSurfaceTabOrder'
import {
  buildFileTabs,
  buildPageTabs,
  fileSurfaceTabId,
} from './features/right-surface/content-tabs'
import { useBrowserSurface } from './features/browser/useBrowserSurface'
import { tabIdOf } from './features/workspace/types'
import { useAppHotkeys } from './hooks/useAppHotkeys'
import { showToast } from './components/Toast'
import type { FileViewerPanelHandle } from './features/workspace/files/FileViewerPanel'
import './features/browser/browser.css'

const SkillsView = lazy(async () => ({
  default: (await import('./features/skills/SkillsView')).SkillsView,
}))
const AgentRolesView = lazy(async () => ({
  default: (await import('./features/agents/AgentRolesView')).AgentRolesView,
}))
const CollaborationPanel = lazy(async () => ({
  default: (await import('./features/chat/collaboration/CollaborationPanel'))
    .CollaborationPanel,
}))
const InstructionsView = lazy(async () => ({
  default: (await import('./features/instructions/InstructionsView'))
    .InstructionsView,
}))
const SettingsView = lazy(async () => ({
  default: (await import('./features/settings/SettingsView')).SettingsView,
}))
const FileViewerPanel = lazy(async () => ({
  default: (await import('./features/workspace/files/FileViewerPanel'))
    .FileViewerPanel,
}))
const TerminalPanel = lazy(async () => ({
  default: (await import('./features/terminal/TerminalPanel')).TerminalPanel,
}))
const BrowserSurfacePanel = lazy(async () => ({
  default: (await import('./features/browser/BrowserSurfacePanel'))
    .BrowserSurfacePanel,
}))

export interface AppMainProps {
  view: ViewName
  activeSessionId: string | null
  mediaSettings?: ComponentProps<typeof MediaSettingsPanel> & {
    modelKey: string
  }
  /** TopBar 全部 props（contextTitle / 面板开关除外，本组件内推导）。 */
  topBar: Omit<
    ComponentProps<typeof TopBar>,
    | 'mediaSettingsOpen'
    | 'onToggleMediaSettings'
    | 'browserOpen'
    | 'onToggleBrowser'
    | 'contextTitle'
    | 'showWorkspaceToggle'
    | 'workspaceOpen'
    | 'onToggleWorkspace'
    | 'showTerminalToggle'
    | 'terminalOpen'
    | 'onToggleTerminal'
  >
  notice: string | null
  onDismissNotice: () => void
  chat: ComponentProps<typeof ChatView>
  landing: ComponentProps<typeof LandingView>
  settings: ComponentProps<typeof SettingsView>
  instructions: ComponentProps<typeof InstructionsView>
  onUseSkill: ComponentProps<typeof SkillsView>['onUseSkill']
  workspace: {
    open: boolean
    setOpen: Dispatch<SetStateAction<boolean>>
    /** 工作区、浏览器与协作共用的右侧面板宽度。 */
    width: number
    setWidth: Dispatch<SetStateAction<number>>
    panel: ComponentProps<typeof FileViewerPanel> & {
      onSelectTab: (id: string) => void
      ref?: React.RefObject<FileViewerPanelHandle | null>
    }
  }
  terminal: {
    open: boolean
    onToggle: () => void
    activeProjectId: string | null
    confirm: ComponentProps<typeof FileViewerPanel>['confirm']
  }
}

/**
 * 主内容区：TopBar（标题按视图推导）+ 六视图分支（chat/landing/settings/
 * skills/agents/instructions）+ chat 视图的右侧工作区面板。各分组 props
 * 用 ComponentProps 从视图组件派生，编译期约束、无平行类型。
 */
export function AppMain(props: AppMainProps): React.JSX.Element {
  const { view, activeSessionId, notice, workspace, terminal } = props
  const navigation = useBrowserNavigationFailure(activeSessionId)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const [fileActionsTarget, setFileActionsTarget] =
    useState<HTMLDivElement | null>(null)
  const [externalActionTarget, setExternalActionTarget] =
    useState<HTMLDivElement | null>(null)
  const [activeTool, setActiveTool] = useState<
    'files' | 'terminal' | 'collaboration' | 'media' | null
  >(null)
  const [collaborationOpen, setCollaborationOpen] = useState(false)
  const [mediaClosed, setMediaClosed] = useState(false)
  const mediaModelKey = props.mediaSettings?.modelKey
  const { open: browserOpen } = useBrowserPanelState()
  const [browserOpened, setBrowserOpened] = useState(browserOpen)
  useEffect(() => {
    if (browserOpen) setBrowserOpened(true)
  }, [browserOpen])
  const browser = useBrowserSurface(browserOpen)
  const [surfaceExpanded, setSurfaceExpanded] = useState(false)
  const activeFileTab = workspace.panel.openTabs.find(
    (tab) => tabIdOf(tab) === workspace.panel.activeTabId,
  )
  const fileNavigationNonce = activeFileTab?.nonce
  const handledFileNavigation = useRef(0)
  useEffect(() => {
    if (
      fileNavigationNonce === undefined ||
      fileNavigationNonce <= handledFileNavigation.current
    )
      return
    handledFileNavigation.current = fileNavigationNonce
    if (view === 'chat' && workspace.open) {
      setActiveTool('files')
      setBrowserPanelOpen(false)
    }
  }, [fileNavigationNonce, view, workspace.open])
  useEffect(() => {
    setSurfaceExpanded(false)
  }, [activeSessionId])
  useEffect(() => {
    setMediaClosed(false)
    if (!mediaModelKey) return
    setActiveTool('media')
    setBrowserPanelOpen(false)
  }, [mediaModelKey])
  const tools: SurfaceTab[] = []
  const showTerminal = !isTerminalEntryDisabled() || terminal.open
  const selectTool = (
    tool: 'files' | 'terminal' | 'collaboration' | 'media',
  ) => {
    setActiveTool(tool)
    setBrowserPanelOpen(false)
    if (tool === 'media') setMediaClosed(false)
    if (tool === 'files') workspace.setOpen(true)
    if (tool === 'terminal' && !terminal.open) terminal.onToggle()
    if (tool === 'collaboration') setCollaborationOpen(true)
  }
  const showBrowser = () => setBrowserPanelOpen(true)
  const closeTool = (id: string) => {
    if (id === 'media') setMediaClosed(true)
    if (id === 'files') workspace.setOpen(false)
    if (id === 'terminal' && terminal.open) terminal.onToggle()
    if (id === 'collaboration') setCollaborationOpen(false)
    if (visibleTool === id) {
      const next = tools.find((tab) => tab.id !== id)
      if (next) next.select()
      else if (id !== 'media') showBrowser()
    }
  }
  if (view === 'chat') {
    if (props.mediaSettings && !mediaClosed)
      tools.push({
        id: 'media',
        title:
          mediaKind(props.mediaSettings.format) === 'image'
            ? '图片参数'
            : '视频参数',
        icon: 'settings',
        select: () => selectTool('media'),
        close: () => closeTool('media'),
      })
    if (terminal.open)
      tools.push({
        id: 'terminal',
        title: '终端',
        icon: 'terminal',
        select: () => selectTool('terminal'),
        close: () => closeTool('terminal'),
      })
    if (collaborationOpen)
      tools.push({
        id: 'collaboration',
        title: '协作',
        icon: 'chat',
        select: () => selectTool('collaboration'),
        close: () => closeTool('collaboration'),
      })
    if (workspace.open)
      tools.push({
        id: 'files',
        title: '文件',
        icon: 'folder',
        placeholder: true,
        select: () => selectTool('files'),
        close: () => closeTool('files'),
      })
  }
  const visibleTool = browserOpen
    ? null
    : (tools.find((tab) => tab.id === activeTool)?.id ?? tools[0]?.id)
  const filesVisible = visibleTool === 'files'
  const surfaceOpen =
    browserOpen || (visibleTool !== undefined && visibleTool !== null)
  const fileTabs = buildFileTabs(
    workspace.panel.openTabs,
    workspace.panel.dirtyPaths,
    (id) => {
      workspace.panel.onSelectTab(id)
      selectTool('files')
    },
    workspace.panel.onRequestCloseTab,
  )
  const pageTabs = buildPageTabs(browser, showBrowser)
  const activeId = browserOpen
    ? (
        pageTabs.find(
          (tab) => tab.id === `browser-${browser.state?.activeTabId}`,
        ) ?? pageTabs[0]
      )?.id
    : visibleTool === 'files' && activeFileTab
      ? fileSurfaceTabId(activeFileTab)
      : (visibleTool ?? undefined)
  const surface = useSurfaceTabOrder(
    [
      ...tools.filter((tab) => tab.id !== 'files' || fileTabs.length === 0),
      ...fileTabs.map((tab) => ({ ...tab, hidden: view !== 'chat' })),
      ...pageTabs,
    ],
    activeId,
    surfaceOpen ? `${view}:${workspace.panel.project?.id ?? ''}` : null,
  )
  useAppHotkeys({
    saveActive: () => {
      if (
        visibleTool !== 'files' ||
        !activeFileTab ||
        activeFileTab.mode === 'diff'
      )
        return
      if (!workspace.panel.dirtyPaths.has(activeFileTab.path)) return
      void workspace.panel.ref?.current
        ?.saveDirty(activeFileTab.path)
        .then((ok) => {
          if (!ok) showToast('保存失败，请在编辑器中查看错误', 'error')
        })
    },
    closeActiveTab: () => {
      const tab = surface.tabs.find((tab) => tab.id === activeId)
      if (tab?.icon === 'file' || tab?.icon === 'diff' || tab?.icon === 'globe')
        tab.close?.()
    },
  })
  useEffect(() => {
    if (!surfaceOpen) setSurfaceExpanded(false)
  }, [surfaceOpen])
  const closeSurface = () => {
    setSurfaceExpanded(false)
    setBrowserPanelOpen(false)
    setActiveTool(null)
    workspace.setOpen(false)
    setCollaborationOpen(false)
    setMediaClosed(true)
    if (terminal.open) terminal.onToggle()
  }
  const contextTitle =
    view === 'settings'
      ? '设置'
      : view === 'skills'
        ? '技能'
        : view === 'agents'
          ? 'Agent 角色'
          : view === 'instructions'
            ? '指令'
            : activeSessionId
              ? (props.chat.sessionData?.session?.title ?? '对话')
              : props.landing.project
                ? props.landing.project.name
                : '新对话'

  return (
    <div
      className={`main-pane surface-split-layout${surfaceExpanded ? ' surface-expanded' : ''}`}
    >
      <div
        className="main-chat-column"
        hidden={surfaceExpanded}
        inert={surfaceExpanded}
      >
        <TopBar
          {...props.topBar}
          sessionId={activeSessionId}
          mediaSettingsOpen={visibleTool === 'media'}
          onToggleMediaSettings={
            view === 'chat' && props.mediaSettings
              ? () =>
                  visibleTool === 'media'
                    ? closeTool('media')
                    : selectTool('media')
              : undefined
          }
          collaborationOpen={visibleTool === 'collaboration'}
          onToggleCollaboration={
            view === 'chat' ? () => selectTool('collaboration') : undefined
          }
          contextTitle={contextTitle}
          browserOpen={browserOpen}
          onToggleBrowser={browserOpen ? closeSurface : showBrowser}
          showWorkspaceToggle={view === 'chat'}
          workspaceOpen={visibleTool === 'files'}
          onToggleWorkspace={() => selectTool('files')}
          showTerminalToggle={view === 'chat' && showTerminal}
          terminalOpen={visibleTool === 'terminal'}
          onToggleTerminal={() => selectTool('terminal')}
        />
        {notice && (
          <div className="notice" role="alert" aria-live="assertive">
            <span>{notice}</span>
            <button
              type="button"
              className="ghost"
              onClick={props.onDismissNotice}
            >
              关闭
            </button>
          </div>
        )}
        <div className="content-area">
          <div className="content-main">
            <Suspense fallback={<p role="status">正在加载页面…</p>}>
              {view === 'settings' ? (
                <SettingsView {...props.settings} />
              ) : view === 'skills' ? (
                <SkillsView onUseSkill={props.onUseSkill} />
              ) : view === 'agents' ? (
                <AgentRolesView
                  profiles={props.settings.profiles}
                  initialProjectId={terminal.activeProjectId}
                  confirm={terminal.confirm}
                />
              ) : view === 'instructions' ? (
                <InstructionsView {...props.instructions} />
              ) : activeSessionId !== null ? (
                <ChatView {...props.chat} />
              ) : (
                <LandingView {...props.landing} />
              )}
            </Suspense>
          </div>
        </div>
      </div>
      <div
        ref={surfaceRef}
        className="right-surface"
        style={{
          display: surfaceOpen ? 'flex' : 'none',
          width: surfaceExpanded ? '100%' : workspace.width,
        }}
      >
        <ResizeHandle
          resizeSide="next"
          onResize={(delta, width) => {
            const nextWidth = Math.max(
              360,
              Math.min(
                1200,
                (surfaceRef.current?.getBoundingClientRect().width ?? width) -
                  delta,
              ),
            )
            workspace.setWidth(nextWidth)
          }}
        />
        <div className="right-surface-content">
          <SurfaceHeader
            tabs={surface.tabs}
            fileActionsRef={setFileActionsTarget}
            externalActionRef={setExternalActionTarget}
            activeId={activeId}
            onReorder={surface.reorder}
            newPageDisabled={(browser.state?.tabs.length ?? 0) >= 24}
            onNewPage={() => {
              showBrowser()
              if (browser.state?.available !== false)
                void browser.control({ kind: 'newtab' })
            }}
            expanded={surfaceExpanded}
            onToggleExpanded={() => setSurfaceExpanded((expanded) => !expanded)}
            onCollapse={closeSurface}
          />
          <div
            className="workspace-surface"
            style={{ display: filesVisible ? 'contents' : 'none' }}
          >
            {(filesVisible || workspace.panel.openTabs.length > 0) && (
              <Suspense fallback={<p role="status">正在加载文件面板…</p>}>
                <FileViewerPanel
                  {...workspace.panel}
                  fileActionsTarget={filesVisible ? fileActionsTarget : null}
                  externalActionTarget={
                    filesVisible ? externalActionTarget : null
                  }
                />
              </Suspense>
            )}
          </div>
          {visibleTool === 'media' && props.mediaSettings && (
            <MediaSettingsPanel {...props.mediaSettings} />
          )}
          {visibleTool === 'terminal' && (
            <Suspense fallback={<p role="status">正在加载终端…</p>}>
              <TerminalPanel
                activeProjectId={terminal.activeProjectId}
                confirm={terminal.confirm}
              />
            </Suspense>
          )}
          {view === 'chat' && collaborationOpen && (
            <div
              style={{
                display: visibleTool === 'collaboration' ? 'contents' : 'none',
              }}
            >
              <Suspense fallback={<p>正在加载协作…</p>}>
                <CollaborationPanel
                  key={activeSessionId ?? 'new'}
                  chat={{
                    ...props.chat,
                    onResourceClick: (link) => {
                      props.chat.onResourceClick?.(link)
                      selectTool('files')
                    },
                    onOpenDiff: (path, options) => {
                      props.chat.onOpenDiff?.(path, options)
                      selectTool('files')
                    },
                  }}
                  onCollapse={() => closeTool('collaboration')}
                />
              </Suspense>
            </div>
          )}
          <div
            className="browser-panel-host"
            style={{ display: browserOpen ? 'flex' : 'none' }}
          >
            {(browserOpen || browserOpened) && (
              <Suspense fallback={<p role="status">正在加载浏览器面板…</p>}>
                <BrowserSurfacePanel
                  navigationFailure={navigation.failure}
                  onDismissNavigationFailure={navigation.dismiss}
                  visible={browserOpen}
                  browser={browser}
                  onWorkspace={
                    view === 'chat' ? () => selectTool('files') : undefined
                  }
                  onTerminal={
                    view === 'chat' && showTerminal
                      ? () => selectTool('terminal')
                      : undefined
                  }
                  onCollaboration={
                    view === 'chat'
                      ? () => selectTool('collaboration')
                      : undefined
                  }
                />
              </Suspense>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

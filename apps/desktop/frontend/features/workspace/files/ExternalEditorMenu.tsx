import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type {
  ExternalEditor,
  FileLocationAction,
} from '@reflexion-os-studio/contracts'
import { useRef, useState } from 'react'
import {
  actOnWorkspaceFileLocation,
  listExternalEditors,
  openInExternalEditor,
} from '../../../api/workspace'
import { showToast } from '../../../components/Toast'
import { copyTextToClipboard } from '../../../lib/clipboard'
import { IS_MAC, IS_WINDOWS } from '../../../lib/platform'
import {
  ChevronIcon,
  CopyIcon,
  FolderIcon,
  TerminalIcon,
} from '../../../ui/icons'
import './external-editor-menu.css'

const editorNames: Record<ExternalEditor, string> = {
  word: 'Microsoft Word',
  cursor: 'Cursor',
  idea: 'IntelliJ IDEA',
  vscode: 'Visual Studio Code',
}

const editorGlyphs: Record<ExternalEditor, string> = {
  word: 'W',
  cursor: 'C',
  idea: 'IJ',
  vscode: '</>',
}

const fileManagerName = IS_MAC
  ? '在 Finder 中显示'
  : IS_WINDOWS
    ? '在文件资源管理器中显示'
    : '打开所在文件夹'

type EditorScan =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; editors: ExternalEditor[] }

export function ExternalEditorMenu({
  projectId,
  path,
  disabled,
  beforeOpen,
}: {
  projectId: string
  path: string
  disabled: boolean
  beforeOpen: () => Promise<boolean>
}): React.JSX.Element {
  const [installed, setInstalled] = useState<EditorScan>({ status: 'loading' })
  const [menuOpen, setMenuOpen] = useState(false)
  const [opening, setOpening] = useState(false)
  const latestScan = useRef(0)
  const selectionInProgress = useRef(false)
  const wordFile = /\.docx?$/i.test(path)
  const editors =
    installed.status === 'ready'
      ? installed.editors.filter((editor) => editor !== 'word' || wordFile)
      : []

  function changeMenuOpen(open: boolean): void {
    if (open && selectionInProgress.current) return
    setMenuOpen(open)
    const current = ++latestScan.current
    if (!open) return
    setInstalled({ status: 'loading' })
    void listExternalEditors().then(
      ({ editors }) => {
        if (current === latestScan.current)
          setInstalled({ status: 'ready', editors })
      },
      () => {
        if (current === latestScan.current) setInstalled({ status: 'error' })
      },
    )
  }

  async function runAction(
    errorLabel: string,
    action: () => Promise<void>,
  ): Promise<void> {
    if (selectionInProgress.current) return
    selectionInProgress.current = true
    setOpening(true)
    try {
      await action()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      showToast(`${errorLabel}：${detail}`, 'error')
    } finally {
      selectionInProgress.current = false
      setOpening(false)
    }
  }

  function open(editor: ExternalEditor): Promise<void> {
    return runAction(`无法用 ${editorNames[editor]} 打开文件`, async () => {
      if (await beforeOpen())
        await openInExternalEditor(projectId, path, editor)
    })
  }

  function handleFileLocation(action: FileLocationAction): Promise<void> {
    return runAction('文件操作失败', async () => {
      const { absolutePath } = await actOnWorkspaceFileLocation(
        projectId,
        path,
        action,
      )
      if (action === 'copy_path') {
        if (!absolutePath || !(await copyTextToClipboard(absolutePath))) {
          throw new Error('无法写入剪贴板')
        }
        showToast('已复制文件路径')
      }
    })
  }

  return (
    <div className="workspace-file-external">
      <DropdownMenu.Root open={menuOpen} onOpenChange={changeMenuOpen}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className="file-open-with"
            data-tauri-drag-region="false"
            disabled={disabled}
            aria-disabled={opening || undefined}
            aria-label="用其他应用打开"
            title="用其他应用打开"
          >
            <span
              className="external-editor-glyph external-glyph-folder"
              aria-hidden="true"
            >
              <FolderIcon />
            </span>
            <ChevronIcon />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="external-editor-menu"
            data-browser-occluder
            sideOffset={4}
            align="end"
            collisionPadding={8}
          >
            {editors.map((editor) => (
              <DropdownMenu.Item
                key={editor}
                className="external-editor-item"
                textValue={editorNames[editor]}
                onSelect={() => void open(editor)}
              >
                <span
                  className={`external-editor-glyph external-glyph-${editor}`}
                  aria-hidden="true"
                >
                  {editorGlyphs[editor]}
                </span>
                {editorNames[editor]}
              </DropdownMenu.Item>
            ))}
            {editors.length === 0 && (
              <DropdownMenu.Label
                className="external-editor-status"
                role="status"
              >
                {installed.status === 'loading'
                  ? '正在检查已安装的应用…'
                  : installed.status === 'error'
                    ? '无法获取应用列表'
                    : '未找到支持的编辑器'}
              </DropdownMenu.Label>
            )}
            <DropdownMenu.Item
              className="external-editor-item"
              onSelect={() => void handleFileLocation('terminal')}
            >
              <span
                className="external-editor-glyph external-glyph-terminal"
                aria-hidden="true"
              >
                <TerminalIcon />
              </span>
              在终端中打开
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="external-editor-item"
              onSelect={() => void handleFileLocation('reveal')}
            >
              <span
                className="external-editor-glyph external-glyph-folder"
                aria-hidden="true"
              >
                <FolderIcon />
              </span>
              {fileManagerName}
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="external-editor-separator" />
            <DropdownMenu.Item
              className="external-editor-item"
              onSelect={() => void handleFileLocation('copy_path')}
            >
              <span className="external-editor-glyph" aria-hidden="true">
                <CopyIcon />
              </span>
              复制路径
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  )
}

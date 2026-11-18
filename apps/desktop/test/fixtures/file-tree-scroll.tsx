import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FileTree } from '../../frontend/features/workspace/files/FileTree'
import '../../frontend/styles/style.css'
import '../../frontend/features/workspace/workspace.css'

/**
 * 文件树滚动行为探针：只渲染 FileTree，用固定高度的容器制造可滚动区域。
 * 通过 window.setActive 模拟“右侧已打开某个文件”（activePath 非空）。
 */
function Fixture(): React.JSX.Element {
  const [active, setActive] = useState<string | null>(null)
  const [refreshEpoch, setRefreshEpoch] = useState(0)
  window.setActive = (path: string | null) => setActive(path)
  return (
    <div
      style={{
        height: '600px',
        width: '420px',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <FileTree
        projectId="p"
        systemReady
        activePath={active}
        onOpenFile={(path) => setActive(path)}
        refreshEpoch={refreshEpoch}
        onRefresh={() => setRefreshEpoch((epoch) => epoch + 1)}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)

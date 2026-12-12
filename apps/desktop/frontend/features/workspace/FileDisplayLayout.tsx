import { createContext, type ReactNode } from 'react'

export const FileFitWidthContext = createContext(false)

export function FileDisplayLayout({
  fitWidth,
  children,
}: {
  fitWidth: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="workspace-panel" data-fit-width={fitWidth || undefined}>
      <FileFitWidthContext value={fitWidth}>{children}</FileFitWidthContext>
    </div>
  )
}

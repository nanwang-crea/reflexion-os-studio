import { lazy, Suspense } from 'react'
import type { MonacoSurfaceProps } from './MonacoSurface'

const MonacoSurface = lazy(async () => ({
  default: (await import('./MonacoSurface')).MonacoSurface,
}))

export function LazyMonacoSurface(
  props: MonacoSurfaceProps,
): React.JSX.Element {
  return (
    <Suspense fallback={<div className="content-hint">正在加载编辑器…</div>}>
      <MonacoSurface {...props} />
    </Suspense>
  )
}

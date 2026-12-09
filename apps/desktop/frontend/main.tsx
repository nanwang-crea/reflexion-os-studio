import { initializeOperations } from './api/operations'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense } from 'react'
import { initializeTheme } from './lib/theme'
import { ErrorBoundary } from './components/feedback/ErrorBoundary'
import { installGlobalErrorOverlay } from './lib/global-error-overlay'
import './styles/style.css'
import './styles/sidebar.css'
import './features/chat/chat.css'
import './styles/markdown.css'
import './features/workspace/workspace.css'
import './components/feedback/empty-state.css'
import './styles/product-surfaces.css'
import './styles/themes.css'

const App = lazy(() => import('./App'))
initializeTheme()
initializeOperations()
installGlobalErrorOverlay()

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('#root not found')
createRoot(rootElement).render(
  <ErrorBoundary>
    <Suspense fallback={<p>正在打开…</p>}>
      <App />
    </Suspense>
  </ErrorBoundary>,
)

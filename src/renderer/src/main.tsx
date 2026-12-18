import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'highlight.js/styles/github.css'
import App from './App'
import { ExportView } from './components/ExportView'
import './styles.css'

type ExportRoute = { kind: 'export'; token: string } | { kind: 'invalid' }

function parseExportRoute(): ExportRoute | null {
  const hash = window.location.hash
  if (hash !== '#export' && !hash.startsWith('#export?')) return null
  const queryIndex = hash.indexOf('?')
  if (queryIndex < 0) return { kind: 'invalid' }
  const token = new URLSearchParams(hash.slice(queryIndex + 1)).get('token')?.trim()
  return token ? { kind: 'export', token } : { kind: 'invalid' }
}

const route = parseExportRoute()
const container = document.getElementById('root') as HTMLElement

if (route) {
  document.documentElement.classList.add('export-document-root')
  if (route.kind === 'export') {
    // 导出视图不包 StrictMode，避免开发模式重复执行一次性的 getTask 副作用
    createRoot(container).render(<ExportView token={route.token} />)
  } else {
    createRoot(container).render(
      <div className="export-page p-6 text-sm text-red-600" data-testid="export-error">
        导出任务参数无效
      </div>
    )
  }
} else {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

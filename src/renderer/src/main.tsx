import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'highlight.js/styles/github.css'
import App from './App'
import { ExportView } from './components/ExportView'
import './styles.css'

function exportTokenFromHash(): string | null {
  const hash = window.location.hash
  if (!hash.startsWith('#export')) return null
  const queryIndex = hash.indexOf('?')
  if (queryIndex < 0) return null
  const token = new URLSearchParams(hash.slice(queryIndex + 1)).get('token')
  return token && token.trim() ? token : null
}

const token = exportTokenFromHash()
const container = document.getElementById('root') as HTMLElement

if (token) {
  document.documentElement.classList.add('export-document-root')
  // 导出视图不包 StrictMode，避免开发模式重复执行一次性的 getTask 副作用
  createRoot(container).render(<ExportView token={token} />)
} else {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

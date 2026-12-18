import { isValidElement, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { MermaidDiagram } from './MermaidDiagram'

interface MarkdownViewProps {
  content: string
  streaming?: boolean
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (isValidElement(node)) {
    return extractText((node.props as { children?: ReactNode }).children)
  }
  return ''
}

export function MarkdownView({
  content,
  streaming = false
}: MarkdownViewProps): React.JSX.Element {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { ignoreMissing: true, detect: false }]]}
        components={{
          pre({ children }) {
            const child = Array.isArray(children) ? children[0] : children
            if (isValidElement(child)) {
              const childProps = child.props as { className?: string; children?: ReactNode }
              const className = typeof childProps.className === 'string' ? childProps.className : ''
              if (/\blanguage-mermaid\b/.test(className)) {
                return (
                  <MermaidDiagram
                    code={extractText(childProps.children).replace(/\n$/, '')}
                    streaming={streaming}
                  />
                )
              }
            }
            return <pre>{children}</pre>
          },
          table({ children }) {
            return (
              <div className="table-wrap">
                <table>{children}</table>
              </div>
            )
          },
          a({ href, children }) {
            return (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            )
          }
        }}
      >
        {content}
      </ReactMarkdown>
      {streaming ? <span className="stream-cursor" aria-hidden="true" /> : null}
    </div>
  )
}

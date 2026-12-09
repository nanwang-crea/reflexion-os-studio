import { useEffect, useState } from 'react'
import type { DocumentContent } from './document-content'
import { imageType } from './office-xml'

function DocumentImage({
  bytes,
  mime,
  alt,
}: {
  bytes: Uint8Array
  mime: string
  alt: string
}): React.JSX.Element | null {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const source = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: mime }),
    )
    setUrl(source)
    return () => URL.revokeObjectURL(source)
  }, [bytes, mime])
  return url ? <img src={url} alt={alt} loading="lazy" /> : null
}

export function DocumentPreviewBody({
  content,
  section,
  query,
}: {
  content: DocumentContent
  section: number
  query: string
}): React.JSX.Element {
  const blocks = content.sections[section]?.blocks ?? []
  const key = query.toLowerCase()
  const matches = (text: string) => !!key && text.toLowerCase().includes(key)
  if (!blocks.length)
    return <p className="content-hint">这部分没有可预览的文字或图片。</p>
  return (
    <article className="office-document">
      {blocks.map((block, index) => {
        if (block.kind === 'table') {
          return (
            <div className="office-document-table" key={index}>
              <table>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((cell, column) => (
                        <td key={column}>
                          {matches(cell) ? <mark>{cell}</mark> : cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (block.kind === 'image') {
          const bytes = content.media.get(block.path)
          const mime = imageType(block.path)
          return bytes && mime ? (
            <DocumentImage
              key={`${index}:${block.path}`}
              bytes={bytes}
              mime={mime}
              alt={block.alt}
            />
          ) : null
        }
        const text = block.runs.map((run) => run.text).join('')
        const Heading =
          block.heading && block.heading <= 2
            ? 'h2'
            : block.heading
              ? 'h3'
              : 'p'
        return (
          <Heading key={index}>
            {matches(text) ? (
              <mark>{text}</mark>
            ) : (
              block.runs.map((run, i) => (
                <span
                  key={i}
                  style={{
                    fontWeight: run.bold ? 700 : undefined,
                    fontStyle: run.italic ? 'italic' : undefined,
                  }}
                >
                  {run.text}
                </span>
              ))
            )}
          </Heading>
        )
      })}
    </article>
  )
}

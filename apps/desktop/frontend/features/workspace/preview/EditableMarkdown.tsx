import { memo, useMemo } from 'react'
import type { Components } from 'react-markdown'
import type { ResourceLink } from '@reflexion-os-studio/runtime-client'
import { MarkdownCore } from '../../../components/markdown/md-core'
import { PencilIcon } from '../../../ui/icons'

export const EditableMarkdown = memo(function EditableMarkdown({
  text,
  lineOffset = 0,
  onEditLine,
  onResourceClick,
}: {
  text: string
  lineOffset?: number
  onEditLine?: (line: number) => void
  onResourceClick?: (link: ResourceLink) => void
}) {
  const components = useMemo<Components | undefined>(
    () =>
      onEditLine && {
        p: ({ children, node }) => {
          const localLine = node?.position?.start.line
          return (
            <p className="md-p md-editable-paragraph">
              {children}
              {localLine !== undefined && (
                <button
                  type="button"
                  className="md-edit-paragraph"
                  aria-label={`编辑第 ${lineOffset + localLine} 行`}
                  title={`编辑第 ${lineOffset + localLine} 行`}
                  onClick={() => onEditLine(lineOffset + localLine)}
                >
                  <PencilIcon />
                </button>
              )}
            </p>
          )
        },
      },
    [lineOffset, onEditLine],
  )

  return (
    <MarkdownCore
      text={text}
      bare
      components={components}
      onResourceClick={onResourceClick}
    />
  )
})

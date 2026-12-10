import { PdfReader } from './PdfReader'
import { usePdfDocument } from './usePdfDocument'
import './pdf-preview.css'

export default function PdfFilePreview({
  token,
  sizeBytes,
  name,
}: {
  token: string
  sizeBytes: number
  name: string
}): React.JSX.Element {
  const state = usePdfDocument(token, sizeBytes)
  if (state.status === 'ready') {
    return <PdfReader document={state.document} name={name} />
  }
  return (
    <div className="workspace-panel-empty" role="status">
      {state.status === 'error'
        ? `无法打开「${name}」：${state.message}`
        : `正在打开 ${name}…`}
    </div>
  )
}

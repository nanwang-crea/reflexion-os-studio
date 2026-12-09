export interface DocumentRun {
  text: string
  bold?: boolean
  italic?: boolean
}

export type DocumentBlock =
  | { kind: 'paragraph'; runs: DocumentRun[]; heading?: number }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'image'; path: string; alt: string }

export interface DocumentSection {
  name: string
  blocks: DocumentBlock[]
}

export interface DocumentContent {
  sections: DocumentSection[]
  media: Map<string, Uint8Array>
  truncated: boolean
}

export interface SpreadsheetRow {
  index: number
  cells: string[]
}

export interface SpreadsheetContent {
  sheets: { name: string; columns: string[]; rows: SpreadsheetRow[] }[]
  truncated: boolean
}

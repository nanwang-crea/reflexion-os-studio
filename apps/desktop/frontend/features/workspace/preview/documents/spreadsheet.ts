import { read, set_cptable, utils } from 'xlsx'
import { readOfficeArchive } from './archive'
import type { SpreadsheetContent, SpreadsheetRow } from './document-content'

const MAX_ROWS = 5000
const MAX_COLUMNS = 100
const MAX_SHEETS = 30
const MAX_CELLS = 100_000
const MAX_TEXT = 2_000_000

export async function readSpreadsheet(
  bytes: Uint8Array,
  extension: string,
): Promise<SpreadsheetContent> {
  const delimited = extension === 'csv' || extension === 'tsv'
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && !delimited) {
    readOfficeArchive(bytes, () => false)
  } else if (extension === 'xlsx' || extension === 'ods') {
    throw new Error('文件格式不符，或文件受到密码保护。')
  }
  if (extension === 'xls') {
    const compound = bytes[0] === 0xd0 && bytes[1] === 0xcf
    const rawBiff = bytes[0] === 0x09 && [0, 2, 4, 8].includes(bytes[1])
    if (!compound && !rawBiff) throw new Error('文件格式与 XLS 扩展名不符。')
    set_cptable(await import('xlsx/dist/cpexcel.full.mjs'))
  }
  const options = {
    type: delimited ? ('string' as const) : ('array' as const),
    raw: delimited,
    FS: extension === 'tsv' ? '\t' : extension === 'csv' ? ',' : undefined,
    cellHTML: false,
    cellFormula: false,
    sheetRows: MAX_ROWS + 1,
  }
  const input = delimited ? decodeDelimitedText(bytes) : bytes
  const sheetNames = delimited
    ? undefined
    : read(input, { ...options, bookSheets: true }).SheetNames
  const workbook = read(input, {
    ...options,
    sheets: sheetNames?.slice(0, MAX_SHEETS),
  })
  const names = sheetNames ?? workbook.SheetNames
  if (!names.length) throw new Error('文件没有工作表。')
  let truncated = names.length > MAX_SHEETS
  let cellCount = 0
  let textLength = 0
  const sheets: SpreadsheetContent['sheets'] = []
  for (const name of names.slice(0, MAX_SHEETS)) {
    if (!Object.hasOwn(workbook.Sheets, name)) continue
    const sheet = workbook.Sheets[name]
    const rows: SpreadsheetRow[] = []
    const range = sheet['!ref']
    if (!range) {
      sheets.push({ name, rows, columns: [] })
      continue
    }
    const { s, e } = utils.decode_range(range)
    const columnCount = Math.min(e.c - s.c + 1, MAX_COLUMNS)
    const fullRange = utils.decode_range(sheet['!fullref'] ?? range)
    truncated ||=
      fullRange.e.c - fullRange.s.c + 1 > MAX_COLUMNS ||
      fullRange.e.r >= MAX_ROWS
    const columns = Array.from({ length: columnCount }, (_, i) =>
      utils.encode_col(s.c + i),
    )
    for (let row = s.r; row <= e.r && row < MAX_ROWS; row++) {
      if (cellCount + columnCount > MAX_CELLS || textLength > MAX_TEXT) {
        truncated = true
        break
      }
      const cells = columns.map((column) => {
        const cell = sheet[`${column}${row + 1}`]
        const value = String(cell?.w ?? cell?.v ?? '')
        if (value.length > 4000) truncated = true
        textLength += Math.min(value.length, 4000)
        return value.slice(0, 4000)
      })
      rows.push({ index: row + 1, cells })
      cellCount += columnCount
    }
    sheets.push({ name, rows, columns })
  }
  if (!sheets.length) throw new Error('无法读取工作表。')
  return { sheets, truncated }
}

function decodeDelimitedText(bytes: Uint8Array): string {
  // Excel's Unicode text export can contain either UTF-16 byte order.
  let encoding = 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    throw new Error('文本编码无法读取，请另存为 UTF-8 或带 BOM 的 UTF-16。')
  }
}

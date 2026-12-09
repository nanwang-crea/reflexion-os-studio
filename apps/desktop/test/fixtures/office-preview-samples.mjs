import { strToU8, zipSync } from 'fflate'
import { CFB, utils, write } from 'xlsx'

const zip = (parts) =>
  zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)]),
    ),
  )

function legacyWord(text) {
  const word = new Uint8Array(512 + text.length * 2)
  const fib = new DataView(word.buffer)
  fib.setUint16(0, 0xa5ec, true)
  fib.setUint16(2, 0xc1, true)
  fib.setUint32(0x4c, text.length, true)
  fib.setUint32(0x1a6, 21, true)
  for (let i = 0; i < text.length; i++)
    fib.setUint16(512 + i * 2, text.charCodeAt(i), true)
  const table = new Uint8Array(21)
  const clx = new DataView(table.buffer)
  table[0] = 2
  clx.setUint32(1, 16, true)
  clx.setUint32(9, text.length, true)
  clx.setUint32(15, 512, true)
  const container = CFB.utils.cfb_new()
  CFB.utils.cfb_add(container, 'WordDocument', word)
  CFB.utils.cfb_add(container, '0Table', table)
  return CFB.write(container, { type: 'array' })
}

export function officeSample(name) {
  switch (name) {
    case 'notice.docx':
      return zip({
        'word/document.xml':
          '<w:document xmlns:w="urn:word"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>会议纪要</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>预算</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
      })
    case 'old.doc':
      return legacyWord('旧版 Word 正文')
    case 'brief.pptx':
      return zip({
        'ppt/presentation.xml':
          '<p:presentation xmlns:p="urn:ppt" xmlns:r="urn:rels"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
        'ppt/_rels/presentation.xml.rels':
          '<Relationships><Relationship Id="rId1" Target="slides/slide5.xml"/></Relationships>',
        'ppt/slides/slide5.xml':
          '<p:sld xmlns:p="urn:ppt" xmlns:a="urn:drawing"><p:spTree><p:sp><a:p><a:r><a:t>项目概览</a:t></a:r></a:p></p:sp></p:spTree></p:sld>',
      })
    case 'minutes.odt':
      return zip({
        'content.xml':
          '<office:document-content xmlns:office="urn:office" xmlns:text="urn:text"><office:body><office:text><text:h text:outline-level="1">开放文档</text:h><text:p>正文内容</text:p></office:text></office:body></office:document-content>',
      })
    case 'slides.odp':
      return zip({
        'content.xml':
          '<office:document-content xmlns:office="urn:office" xmlns:text="urn:text" xmlns:draw="urn:draw"><office:body><office:presentation><draw:page draw:name="第一页"><draw:frame><text:p>开放幻灯片</text:p></draw:frame></draw:page></office:presentation></office:body></office:document-content>',
      })
    case 'stock.csv':
      return strToU8('编号,名称\n001,"第一项,带逗号"')
    case 'stock.tsv': {
      const text = '\ufeff编号\t名称\n001\t制表符数据'
      const bytes = new Uint8Array(text.length * 2)
      const view = new DataView(bytes.buffer)
      for (let index = 0; index < text.length; index++) {
        view.setUint16(index * 2, text.charCodeAt(index), true)
      }
      return bytes
    }
    case 'broken.xlsx':
      return strToU8('not a document')
    default: {
      const book = utils.book_new()
      utils.book_append_sheet(
        book,
        utils.aoa_to_sheet([['商品'], ['样品']]),
        '目录',
      )
      utils.book_append_sheet(book, utils.aoa_to_sheet([['核对记录']]), '记录')
      return write(book, { type: 'array', bookType: name.split('.').pop() })
    }
  }
}

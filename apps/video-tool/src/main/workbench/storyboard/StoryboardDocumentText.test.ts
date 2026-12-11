import { afterEach, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import ExcelJS from 'exceljs'
import { ZipFile } from 'yazl'
import { extractStoryboardDocumentText } from './StoryboardDocumentText'
const dirs:string[]=[]
afterEach(async()=>{await Promise.all(dirs.splice(0).map(dir=>rm(dir,{recursive:true,force:true})))})
async function fixture(name:string,bytes:Uint8Array|string){const dir=await mkdtemp(join(process.cwd(),'../../tmp/storyboard-doc-'));dirs.push(dir);const file=join(dir,name);await writeFile(file,bytes);return file}
it('extracts complete Chinese Markdown and worksheet values without executing spreadsheet formulas',async()=>{
  const markdown='# 中文资料\n\n镜头参考，完整保留。\n'+ '长段落\n'.repeat(200)
  expect(await extractStoryboardDocumentText(await fixture('素材.md',markdown),'素材.md')).toBe(markdown.trim())
  const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('镜头参数')
  sheet.addRow(['镜头','描述','秒数']);sheet.addRow(['01','人物走入画面',8]);sheet.getCell('D2').value={formula:'2+3',result:5}
  const text=await extractStoryboardDocumentText(await fixture('参考.xlsx',Buffer.from(await workbook.xlsx.writeBuffer())),'参考.xlsx')
  expect(text).toContain('镜头参数');expect(text).toContain('人物走入画面\t8\t5')
})
it('extracts readable Word paragraphs and PDF pages',async()=>{
  const zip=new ZipFile(),chunks:Buffer[]=[]
  zip.addBuffer(Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),'[Content_Types].xml')
  zip.addBuffer(Buffer.from('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>完整中文 Word 参考</w:t></w:r></w:p><w:p><w:r><w:t>第二段镜头描述</w:t></w:r></w:p></w:body></w:document>'),'word/document.xml')
  const bytes=await new Promise<Buffer>((resolve,reject)=>{zip.outputStream.on('data',chunk=>chunks.push(chunk));zip.outputStream.on('end',()=>resolve(Buffer.concat(chunks)));zip.outputStream.on('error',reject);zip.end()})
  expect(await extractStoryboardDocumentText(await fixture('参考.docx',bytes),'参考.docx')).toContain('完整中文 Word 参考\n\n第二段镜头描述')
  const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica)
  pdf.addPage().drawText('Readable storyboard reference',{font});pdf.addPage().drawText('Second page remains complete',{font})
  const extracted=await extractStoryboardDocumentText(await fixture('参考.pdf',await pdf.save()),'参考.pdf')
  expect(extracted).toContain('Readable storyboard reference');expect(extracted).toContain('Second page remains complete')
})
it('rejects oversized extracted text, image-only PDFs and unsupported old spreadsheet formats clearly',async()=>{
  await expect(extractStoryboardDocumentText(await fixture('too-long.md','a'.repeat(300001)),'too-long.md')).rejects.toMatchObject({code:'storyboard_document_invalid'})
  const pdf=await PDFDocument.create();pdf.addPage()
  await expect(extractStoryboardDocumentText(await fixture('scan.pdf',await pdf.save()),'scan.pdf')).rejects.toMatchObject({code:'storyboard_document_invalid'})
  await expect(extractStoryboardDocumentText(await fixture('old.xls','not a workbook'),'old.xls')).rejects.toMatchObject({code:'storyboard_document_invalid'})
})

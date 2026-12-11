import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { ZipFile } from 'yazl'
import { createAcceptedGenerationRun, type GenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { sanitizeTextAttachments, type ProviderHttpRequest, type WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import { compileTextDocumentContext } from '../../../documents/TextDocumentContext'
import { ManagedTextDocumentInputStore } from './ManagedTextDocumentInputStore'
import { TextGenerationExecutor } from './TextGenerationExecutor'
import { OpenAiTextProviderGateway } from './TextProviderGateway'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))) })
const directory = async () => { const root = join(process.cwd(), '../../tmp'); await mkdir(root, { recursive: true }); const value = await mkdtemp(join(root, 'text-documents-')); directories.push(value); return value }
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const contextFor = (run: GenerationRun) => ({ run, clock: { now: () => '2026-10-21T00:00:00.000Z' }, ids: { nextId: (prefix: string) => prefix + '-fixture' }, cancellation: { aborted: false, throwIfAborted() {} } })
const textRun = (attachments: readonly WorkflowTextGenerationAttachment[]) => createAcceptedGenerationRun({
  type: 'start_generation', commandId: 'document-command', workflowId: 'document-workflow', nodeId: 'original-target', mediaKind: 'text',
  inputSnapshot: { prompt: 'Read the documents and visuals in attachment order.', attachments } as unknown as JsonObject,
  configurationSnapshot: { model: 'gpt-6.1-sol', providerId: 'fixture-provider', modelConfigId: 'sol-exact', providerProfileId: 'fixture-provider', providerConnectionId: 'fixture-connection', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'gpt-6.1-sol', maxTokens: 128 },
  submittedBy: 'user', expectedNodeRevision: 1,
}, 1, { clock: { now: () => '2026-10-21T00:00:00.000Z' }, ids: { nextId: prefix => prefix + '-fixture' } })
const word = async () => {
  const zip = new ZipFile(), chunks: Buffer[] = []
  zip.addBuffer(Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'), '[Content_Types].xml')
  zip.addBuffer(Buffer.from('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>WORD-CODE: cedar-37</w:t></w:r></w:p></w:body></w:document>'), 'word/document.xml')
  return new Promise<Buffer>((resolve, reject) => { zip.outputStream.on('data', chunk => chunks.push(chunk)); zip.outputStream.on('end', () => resolve(Buffer.concat(chunks))); zip.outputStream.on('error', reject); zip.end() })
}

describe('Main document originals and visual PDF context', () => {
  it('extracts Markdown, Word, all workbook sheets and UTF-8 tables in a worker without executing formulas', async () => {
    const workbook = new ExcelJS.Workbook()
    workbook.addWorksheet('First sheet').addRow(['EXCEL-CODE', 'willow-83'])
    workbook.addWorksheet('Second sheet').getCell('A1').value = { formula: '2+3', result: 5 }
    const cases = [['notes.md', Buffer.from('# MD-CODE: maple-29'), 'maple-29'], ['notes.docx', await word(), 'cedar-37'], ['notes.xlsx', Buffer.from(await workbook.xlsx.writeBuffer()), 'willow-83'], ['notes.csv', Buffer.from('kind,value\nCSV-CODE,birch-64'), 'birch-64']] as const
    const store = new ManagedTextDocumentInputStore(await directory())
    for (const [name, bytes, expected] of cases) {
      const descriptor = await store.put(bytes, name)
      expect(descriptor).toMatchObject({ kind: 'document', inputId: hash(bytes), contentHash: hash(bytes), sizeBytes: bytes.byteLength, processing: 'text-extraction' })
      expect(sanitizeTextAttachments([descriptor])).toEqual([descriptor])
      const restarted = new ManagedTextDocumentInputStore(join(store.directory, '../..'))
      const resolved = await restarted.read(descriptor)
      expect(resolved.text).toContain(expected)
      if (name.endsWith('xlsx')) { expect(resolved.text).toContain('Second sheet'); expect(resolved.text).toContain('5') }
    }
  })

  it('renders all PDF pages including a textless chart in stable order and preserves visual colors', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica)
    const first = pdf.addPage([200, 200]); first.drawRectangle({ x: 0, y: 0, width: 200, height: 200, color: rgb(1, 0, 0) }); first.drawText('PDF-CODE: oak-52', { font, size: 12, x: 10, y: 160 })
    pdf.addPage([200, 200]).drawRectangle({ x: 0, y: 0, width: 200, height: 200, color: rgb(0, 0, 1) })
    const bytes = await pdf.save(), store = new ManagedTextDocumentInputStore(await directory())
    const descriptor = await store.put(bytes, 'visual.pdf'), resolved = await store.read(descriptor)
    expect(descriptor).toMatchObject({ format: 'pdf', processing: 'pdf-pages', pageCount: 2, contentHash: hash(bytes), mimeType: 'application/pdf' })
    expect(resolved.text).toContain('oak-52'); expect(resolved.pages.map(page => page.pageNumber)).toEqual([1, 2])
    const red = await sharp(resolved.pages[0]!.bytes).stats(), blue = await sharp(resolved.pages[1]!.bytes).stats()
    expect(red.channels[0]!.mean).toBeGreaterThan(200); expect(red.channels[2]!.mean).toBeLessThan(40)
    expect(blue.channels[2]!.mean).toBeGreaterThan(200); expect(blue.channels[0]!.mean).toBeLessThan(40)
  })

  it.each(['chat-completions', 'responses'] as const)('serializes exact Sol model with image + document + ordered PDF pages through %s', async protocol => {
    const store = new ManagedTextDocumentInputStore(await directory()), document = await store.put(Buffer.from('SECRET-CODE: fern-46'), 'mixed.md')
    const pdf = await PDFDocument.create(); pdf.addPage([80, 80]).drawRectangle({ x: 0, y: 0, width: 80, height: 80, color: rgb(0, 1, 0) })
    const visual = await store.put(await pdf.save(), 'scan.pdf')
    expect(visual.characterCount).toBe(0)
    const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#ff00ff' } }).png().toBuffer()
    const imageDescriptor = { kind: 'image' as const, inputId: hash(image), contentHash: hash(image), contentIdentity: 'sha256:' + hash(image), mimeType: 'image/png' as const, width: 4, height: 4, sizeBytes: image.byteLength }
    const finalRequests: ProviderHttpRequest[] = []
    const gateway = new OpenAiTextProviderGateway({
      resolveBinding: async () => ({ modelConfigId: 'sol-exact', providerProfileId: 'fixture-provider', providerConnectionId: 'fixture-connection', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'gpt-6.1-sol', baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture-key', accountScope: 'fixture-account', capabilities: { protocol, supportsImageInput: true, supportsTemperature: false, tokenParameter: protocol === 'responses' ? 'max_output_tokens' : 'max_completion_tokens' } }),
      httpClient: { request: async request => { finalRequests.push(request); return { status: 200, elapsedMs: 1, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(protocol === 'responses' ? { status: 'completed', model: 'gpt-6.1-sol', output_text: 'fern-46; magenta then green page' } : { model: 'gpt-6.1-sol', choices: [{ finish_reason: 'stop', message: { content: 'fern-46; magenta then green page' } }] })) } } },
    })
    const executor = new TextGenerationExecutor(gateway, undefined, undefined, undefined, { resolve: async (attachment, signal) => attachment.kind === 'document' ? store.read(attachment, signal) : { kind: 'image', mimeType: 'image/png', bytes: image } })
    const run = textRun([imageDescriptor, document, visual]), context = contextFor(run)
    expect((await executor.submit(await executor.prepare(context), context)).disposition).toBe('completed')
    expect(finalRequests).toHaveLength(1)
    const request = JSON.parse(finalRequests[0]!.body as string)
    expect(request.model).toBe('gpt-6.1-sol')
    const parts = protocol === 'responses' ? request.input[0].content : request.messages[0].content
    const images = parts.filter((part: { type: string }) => part.type === (protocol === 'responses' ? 'input_image' : 'image_url'))
    expect(images).toHaveLength(2)
    expect((protocol === 'responses' ? images[0].image_url : images[0].image_url.url)).toBe('data:image/png;base64,' + image.toString('base64'))
    expect(JSON.stringify(parts)).toContain('fern-46'); expect(JSON.stringify(parts)).toContain('page 1 of 1')
    const pageUrl = protocol === 'responses' ? images[1].image_url : images[1].image_url.url
    expect(pageUrl).toMatch(/^data:image\/jpeg;base64,/u)
    const stats = await sharp(Buffer.from(pageUrl.split(',')[1], 'base64')).stats()
    expect(stats.channels[1]!.mean).toBeGreaterThan(200)
  })

  it('rejects tampered originals and overlong PDFs before any provider request', async () => {
    const store = new ManagedTextDocumentInputStore(await directory()), descriptor = await store.put(Buffer.from('original'), 'original.md')
    await writeFile(join(store.directory, descriptor.inputId + '.original'), 'modified')
    await expect(store.read(descriptor)).rejects.toMatchObject({ code: 'text_document_original_invalid' })
    const pdf = await PDFDocument.create(); for (let page = 0; page < 17; page++) pdf.addPage([20, 20])
    await expect(compileTextDocumentContext(await pdf.save(), 'too-many.pdf')).rejects.toMatchObject({ code: 'text_document_invalid' })
  })

  it('cancels parser workers and keeps Main responsive while compiling a document', async () => {
    const controller = new AbortController(), root = await directory(), store = new ManagedTextDocumentInputStore(root)
    const task = store.put(await word(), 'cancel.docx', controller.signal)
    let tick = false; setImmediate(() => { tick = true; controller.abort(Object.assign(new Error('fixture-cancel'), { code: 'fixture_cancel' })) })
    await expect(task).rejects.toMatchObject({ code: 'fixture_cancel' }); expect(tick).toBe(true)
    expect(await store.put(Buffer.from('next operation succeeds'), 'next.md')).toMatchObject({ kind: 'document' })
  })
})

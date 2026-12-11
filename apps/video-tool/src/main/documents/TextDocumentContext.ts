import { createRequire } from 'node:module'
import { extname } from 'node:path'
import { Worker } from 'node:worker_threads'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { TextDocumentWorkerSlots } from './TextDocumentWorkerSlots'

export const TEXT_DOCUMENT_EXTENSIONS = ['txt', 'md', 'markdown', 'doc', 'docx', 'pdf', 'xlsx', 'csv', 'tsv'] as const
export type TextDocumentFormat = (typeof TEXT_DOCUMENT_EXTENSIONS)[number]
export type TextDocumentContext = Readonly<{
  format: TextDocumentFormat
  text: string
  pages: readonly Readonly<{ pageNumber: number; mimeType: 'image/jpeg'; bytes: Uint8Array }>[]
}>
export const textDocumentMimeTypes: Readonly<Record<TextDocumentFormat, string>> = Object.freeze({
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', tsv: 'text/tab-separated-values',
})

// Keep CPU-heavy parsers, decompression, font loading and page rendering outside Main.
// Every worker is bounded and terminates on cancellation, including synchronous parsers.
const documentWorker = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
const path = require('node:path');
const bytes = Buffer.from(workerData.bytes), format = workerData.format, modules = workerData.modules;
const invalid = message => { throw new Error(message) };
const archive = async () => new Promise((resolve,reject) => require(modules.yauzl).fromBuffer(bytes,{lazyEntries:true},(error,zip)=>{
  if(error||!zip){reject(error||new Error('Invalid Office archive.'));return}
  let total=0,count=0,settled=false;
  const fail=error=>{if(settled)return;settled=true;zip.close();reject(error)};
  zip.on('error',fail);zip.on('end',()=>{if(!settled){settled=true;resolve()}});
  zip.on('entry',entry=>{total+=entry.uncompressedSize;count++;
    if(count>5000||total>80*1024**2||(entry.generalPurposeBitFlag&1)){fail(new Error('The document archive is encrypted or too large.'));return}
    zip.readEntry()
  });zip.readEntry();
}));
(async()=>{
  let text='',pages=[];
  if(['txt','md','markdown','csv','tsv'].includes(format)){
    text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  }else if(format==='docx'){
    await archive();text=(await require(modules.mammoth).extractRawText({buffer:bytes})).value;
  }else if(format==='doc'){
    const WordExtractor=require(modules.word);text=(await new WordExtractor().extract(bytes)).getBody();
  }else if(format==='xlsx'){
    await archive();const ExcelJS=require(modules.excel),book=new ExcelJS.Workbook();
    await book.xlsx.load(bytes);const lines=[];let count=0,length=0;
    book.eachSheet(sheet=>{lines.push('## '+sheet.name);sheet.eachRow(row=>{const values=[];
      row.eachCell({includeEmpty:true},cell=>{if(++count>100000)invalid('The workbook has too many cells.');values.push(cell.text)});
      const line=values.join('\t');length+=line.length;if(length>300000)invalid('The workbook text is too long.');lines.push(line);
    })});text=lines.join('\n');
  }else if(format==='pdf'){
    if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))invalid('The PDF original is invalid.');
    const pdfjs=await import(pathToFileURL(modules.pdf).href);
    const pdfRoot=path.dirname(modules.pdfPackage);
    const canvasModule=createRequire(modules.pdf)('@napi-rs/canvas');
    const task=pdfjs.getDocument({data:new Uint8Array(bytes),useSystemFonts:false,disableFontFace:true,useWorkerFetch:false,stopAtErrors:true,
      standardFontDataUrl:path.join(pdfRoot,'standard_fonts').replaceAll('\\','/')+'/',cMapUrl:path.join(pdfRoot,'cmaps').replaceAll('\\','/')+'/',cMapPacked:true,wasmUrl:path.join(pdfRoot,'wasm').replaceAll('\\','/')+'/'});
    try{
      const pdf=await task.promise;if(pdf.numPages>16)invalid('PDF visual input supports at most 16 pages. Split this PDF first.');
      const texts=[];let characters=0,totalBytes=0;
      for(let number=1;number<=pdf.numPages;number++){
        const page=await pdf.getPage(number),content=await page.getTextContent();
        const extracted=content.items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':' '):'').join('').trim();
        characters+=extracted.length;if(characters>300000)invalid('The PDF text is too long.');
        if(extracted)texts.push('[Page '+number+']\n'+extracted);
        const natural=page.getViewport({scale:1}),scale=Math.min(2,1600/Math.max(natural.width,natural.height));
        const viewport=page.getViewport({scale});
        if(!Number.isFinite(viewport.width)||!Number.isFinite(viewport.height)||viewport.width<1||viewport.height<1)invalid('Invalid PDF page geometry.');
        const canvas=canvasModule.createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
        await page.render({canvasContext:canvas.getContext('2d'),viewport,canvas,background:'rgb(255,255,255)'}).promise;
        const image=canvas.toBuffer('image/jpeg',85);totalBytes+=image.byteLength;
        if(totalBytes>20*1024**2)invalid('Rendered PDF pages exceed the 20 MiB visual input limit.');
        pages.push({pageNumber:number,mimeType:'image/jpeg',bytes:image});page.cleanup();
      }text=texts.join('\n\n');
    }finally{await task.destroy()}
  }else invalid('Unsupported document format.');
  text=text.replaceAll('\u0000','').trim();
  if(text.length>300000)invalid('The extracted document exceeds 300,000 characters.');
  if(!text&&!pages.length)invalid('This document has no readable content.');
  parentPort.postMessage({ok:true,context:{format,text,pages}});
})().catch(()=>parentPort.postMessage({ok:false}));
`

const workerSlots = new TextDocumentWorkerSlots(2)

export async function compileTextDocumentContext(bytes: Uint8Array, name: string, signal?: AbortSignal): Promise<TextDocumentContext> {
  const format = extname(name).slice(1).toLowerCase() as TextDocumentFormat
  if (!TEXT_DOCUMENT_EXTENSIONS.includes(format) || !bytes.byteLength || bytes.byteLength > 30 * 1024 ** 2) {
    throw Object.assign(new Error('Choose a supported document of at most 30 MiB.'), { code: 'text_document_invalid' })
  }
  const release = await workerSlots.acquire(signal)
  let worker: Worker | undefined, timer: ReturnType<typeof setTimeout> | undefined, abort: (() => void) | undefined
  try {
    const require = createRequire(import.meta.url)
    const modules = { yauzl: require.resolve('yauzl'), mammoth: require.resolve('mammoth'), word: require.resolve('word-extractor'), excel: require.resolve('exceljs'), pdf: require.resolve('pdfjs-dist/legacy/build/pdf.mjs'), pdfPackage: require.resolve('pdfjs-dist/package.json') }
    return await new Promise<TextDocumentContext>((resolve, reject) => {
      worker = new Worker(documentWorker, { eval: true, workerData: { bytes, format, modules }, resourceLimits: { maxOldGenerationSizeMb: 256 } })
      abort = () => reject(signal?.reason ?? Object.assign(new Error('Document preparation cancelled.'), { code: 'aborted' }))
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) { abort(); return }
      timer = setTimeout(() => reject(Object.assign(new Error('Document preparation exceeded 45 seconds.'), { code: 'text_document_timeout' })), 45_000)
      worker.once('error', () => reject(Object.assign(new Error('The document could not be processed.'), { code: 'text_document_invalid' })))
      worker.once('exit', code => { if (code) reject(Object.assign(new Error('Document processing stopped.'), { code: 'text_document_invalid' })) })
      worker.once('message', (message: { ok: boolean; context?: TextDocumentContext }) => {
        if (!message.ok || !message.context) reject(Object.assign(new Error('The document could not be read. Choose an unencrypted document within the page and size limits.'), { code: 'text_document_invalid' }))
        else resolve(Object.freeze({ ...message.context, pages: Object.freeze(message.context.pages.map(page => Object.freeze(page))) }))
      })
    })
  } finally {
    if (timer) clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
    await worker?.terminate(); release()
  }
}

export async function extractTextDocumentContext(filePath: string, name: string, signal?: AbortSignal): Promise<TextDocumentContext> {
  signal?.throwIfAborted()
  return compileTextDocumentContext(await readBoundedRegularFile(filePath, 30 * 1024 ** 2), name, signal)
}

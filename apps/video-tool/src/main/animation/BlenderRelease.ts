import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

const sources = [
  'https://mirrors.nju.edu.cn/blender/release/',
  'https://download.blender.org/release/',
  'https://mirrors.dotsrc.org/blender/release/',
  'https://mirrors.ocf.berkeley.edu/blender/release/',
]

export class ChecksumError extends Error {}

async function* chunksOf(stream:ReadableStream<Uint8Array>) {
  const reader=stream.getReader()
  try {
    while (true) {
      const chunk=await reader.read()
      if (chunk.done) return
      yield chunk.value
    }
  } finally { await reader.cancel().catch(()=>{}) }
}

async function metadata(url: string, signal: AbortSignal) {
  const response = await fetch(url, { redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(12000)]) })
  if (!response.ok || !response.body) throw new Error('Release information unavailable')
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of chunksOf(response.body)) {
    length += chunk.byteLength
    if (length > 1024 * 1024) throw new Error('Unexpected release index')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString()
}

export function newestRelease(index:string, series?:string) {
  const pattern = series ? /\bblender-([1-9]\d?\.\d{1,3}\.\d{1,4})-windows-x64\.zip\b/gu
    : /\bBlender([1-9]\d?\.\d{1,3})\//gu
  const versions = Array.from(index.matchAll(pattern), match=>match[1]!)
    .filter(v=>!series || v.startsWith(series+'.'))
  return versions.sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))[0]
}

export async function blenderRelease(signal:AbortSignal) {
  // Never follow links from a listing. Only the numeric version is used to build URLs.
  const indices = await Promise.all(sources.map(async base=>{
    const series = newestRelease(await metadata(base,signal))
    if (!series) return
    const dir = base+'Blender'+series+'/'
    const version = newestRelease(await metadata(dir,signal),series)
    if (version) return {dir, version}
  }).map(task=>task.catch(()=>undefined)))
  signal.throwIfAborted()
  const latest = indices.filter(v=>v!==undefined).sort((a,b)=>b.version.localeCompare(a.version,'en',{numeric:true}))[0]
  if (!latest) throw new Error('No stable release')
  const {version}=latest
  const name='blender-'+version+'-windows-x64'
  const file=name+'.zip'
  const hashes=await Promise.all(indices.map(async entry=>{
    if (entry?.version!==version) return
    const sums=await metadata(entry.dir+'blender-'+version+'.sha256',signal).catch(()=>'')
    for (const line of sums.split(/\r?\n/u)) {
      const match=/^([a-f0-9]{64})\s+\*?(\S+)\s*$/iu.exec(line)
      if (match?.[2]===file) return {hash:match[1]!.toLowerCase(),url:entry.dir+file}
    }
  }))
  signal.throwIfAborted()
  const records=hashes.filter(v=>v!==undefined)
  const hash=records[0]?.hash
  if (!hash || records.length<2) throw new Error('Insufficient release metadata')
  if (records.some(r=>r.hash!==hash)) throw new ChecksumError()
  return {name, version, hash, urls:records.map(r=>r.url)}
}

export async function downloadBlender(release:Awaited<ReturnType<typeof blenderRelease>>, file:string,
  signal:AbortSignal, progress:(percent:number|undefined)=>void) {
  for (const url of release.urls) {
    signal.throwIfAborted()
    const stalled=new AbortController()
    const stop=AbortSignal.any([signal,stalled.signal,AbortSignal.timeout(3600000)])
    const abort=()=>stalled.abort()
    let timer=setTimeout(abort,30000)
    try {
      const response=await fetch(url,{signal:stop,redirect:'error'})
      if (!response.ok || !response.body) continue
      const total=Number(response.headers.get('content-length'))
      const hash=createHash('sha256')
      let size=0
      const body=response.body
      await pipeline(async function* () {
        for await (const chunk of chunksOf(body)) {
          clearTimeout(timer)
          timer=setTimeout(abort,45000)
          size+=chunk.byteLength
          if (size>1536*1024*1024) throw new Error('Unexpected archive size')
          hash.update(chunk)
          progress(total>0?Math.min(99,Math.floor(size*100/total)):undefined)
          yield chunk
        }
      },createWriteStream(file),{signal:stop})
      if (hash.digest('hex')!==release.hash) throw new ChecksumError()
      return
    } catch(error) {
      if (error instanceof ChecksumError || (error as NodeJS.ErrnoException).code==='ENOSPC') throw error
      signal.throwIfAborted()
    } finally { clearTimeout(timer) }
  }
  throw new Error('Download failed')
}

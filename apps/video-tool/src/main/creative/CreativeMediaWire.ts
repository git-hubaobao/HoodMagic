import { createHash } from 'node:crypto'

/** Inspect the actual adapted request, not filenames or preview URLs. Only
 * content digests and counts are retained; payloads remain in the model wire. */
export function creativeMediaWire(body: unknown): readonly {sha256:string;mimeType:string;sizeBytes:number}[] {
  const results = new Map<string,{sha256:string;mimeType:string;sizeBytes:number}>()
  const visit = (value:unknown):void => {
    if (typeof value === 'string') {
      const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/u.exec(value)
      if (match) {const bytes=Buffer.from(match[2]!,'base64'),sha256=createHash('sha256').update(bytes).digest('hex');results.set(sha256,{sha256,mimeType:match[1]!,sizeBytes:bytes.length})}
    } else if(Array.isArray(value)) value.forEach(visit)
    else if(value&&typeof value==='object') Object.values(value).forEach(visit)
  }
  visit(body)
  return [...results.values()]
}

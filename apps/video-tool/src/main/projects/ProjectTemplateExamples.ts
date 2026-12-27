import {randomUUID} from 'node:crypto'
import {lstat, open, readFile, realpath} from 'node:fs/promises'
import {extname} from 'node:path'
import sharp from 'sharp'
import {archiveDigest, type CreativeArchiveLibrary, type CreativeArchivePayload} from '../creative/CreativeArchiveModel'
import {creativeFingerprint} from '../creative/CreativeStore'
import {pathInside} from '../workbench/projects/ProjectContainerPaths'
import type {StagedProjectContainer} from '../workbench/projects/ProjectContainerReader'
import type {ProjectWriteEntry} from '../workbench/projects/ProjectContainerWriter'

const limit=16*1024**2
const invalid=()=>new Error('Choose up to four distinct local sample images (PNG or JPEG, up to 16 MiB each).')
type Example = {bytes:Buffer;entryId:string;placementId:string}
// Strip filenames and metadata. Only bounded, single-frame, decoded pixels
// enter a public template. Never fetch a locator supplied by the template.
async function normalize(bytes:Buffer) {
  const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  if(!bytes.length||bytes.length>limit||(!png&&bytes.readUInt16BE(0)!==0xffd8))throw invalid()
  const image=sharp(bytes,{limitInputPixels:16_000_000,failOn:'warning'})
  const metadata=await image.metadata()
  if(!['png','jpeg'].includes(metadata.format)|| (metadata.pages??1)!==1)throw invalid()
  const result=await image.rotate().toColourspace('srgb').ensureAlpha().png({compressionLevel:6}).toBuffer()
  if(result.length>limit)throw invalid()
  return result
}
export async function selectedExamples(host:string,paths:readonly string[]) {
  if(!paths.length||paths.length>4)throw invalid()
  const root=await realpath(host), examples:Example[]=[]
  for(const path of paths){
    if(!['.png','.jpg','.jpeg'].includes(extname(path).toLowerCase())||path.startsWith('\\\\'))throw invalid()
    const actual=await realpath(path), stat=await lstat(path)
    if(pathInside(root,actual)||!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>limit)throw invalid()
    const handle=await open(actual,'r')
    try {
      const current=await handle.stat()
      if(current.ino!==stat.ino||current.dev!==stat.dev||current.size!==stat.size||current.nlink!==1)throw invalid()
      const bytes=Buffer.alloc(current.size)
      if((await handle.read(bytes)).bytesRead!==bytes.length)throw invalid()
      examples.push({bytes:await normalize(bytes),entryId:randomUUID(),placementId:randomUUID()})
    } finally {await handle.close()}
  }
  return examples
}
export function exampleLibrary(examples:readonly Example[],createdAt:string) {
  const entries:ProjectWriteEntry[]=[], originals:CreativeArchivePayload['originals'][number][]=[]
  const items:CreativeArchiveLibrary['entries'][number][]=[],placements:CreativeArchiveLibrary['placements'][number][]=[]
  for(const [i,{bytes,entryId,placementId}] of examples.entries()) {
    const sha256=archiveDigest(bytes),contentId=`${sha256}.png`,path=`blobs/${contentId}`,sizeBytes=bytes.length,name=`Example ${i+1}.png`
    if(entries.some(e=>e.sha256===sha256))throw invalid()
    entries.push({path,sha256,sizeBytes,source:{kind:'bytes',bytes}})
    originals.push({contentId,sha256,sizeBytes,path,name,mimeType:'image/png'})
    items.push({id:entryId,title:name,contentKind:'image',revision:1,createdAt,source:{kind:'managed_file',fileId:contentId},contentId,categories:[]})
    placements.push({id:placementId,entryId,folderId:null,revision:1,origin:'local'})
  }
  return {entries,payload:{originals,library:{entries:items,placements,folders:[]}}}
}
export async function verifiedExamples(stage:StagedProjectContainer,payload:CreativeArchivePayload,createdAt:string){
  if(payload.originals.length>4)throw invalid()
  const examples:Example[]=[]
  for(const [i,item] of payload.originals.entries()) {
    const file=stage.files.get(item.path),entry=payload.library?.entries[i],placement=payload.library?.placements[i]
    if(!file||file.sizeBytes>limit||!entry||!placement)throw invalid()
    const bytes=await readFile(file.filePath)
    if(!(await normalize(bytes)).equals(bytes))throw invalid()
    examples.push({bytes,entryId:entry.id,placementId:placement.id})
  }
  const result=exampleLibrary(examples,createdAt)
  if(creativeFingerprint(result.payload)!==creativeFingerprint({originals:payload.originals,library:payload.library}))throw invalid()
  return result
}

import { createHash } from 'node:crypto'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { DIRECTOR_PORTABLE_SOURCE_FORMAT } from '../../workbench/director/DirectorPortableSourceValidation'
import { canonicalWorkbenchJson } from '../../workbench/SqliteWorkbenchRecords'
import type { InlineProjectOriginal } from '../../workbench/projects/PortableProjectAssembly'
import type { ProjectFileDirectors } from './ProjectFileDirectors'
import { unsupported } from './ProjectFileLibrary'

// The root sidecar and the nested board must freeze the *same* version, not
// just any scene producing the same pixels. Compare canonical bytes, including
// camera, shot, textures and trajectory, against the verified board blob hash.
function frozen(directors:ProjectFileDirectors|undefined, exportId:string):InlineProjectOriginal {
  const output=directors?.outputs.find(o=>o.exportId===exportId)
  const original=directors?.originals.find(o=>o.contentId===output?.contentId)
  if(!output||!original)throw unsupported()
  const bytes=Buffer.from(canonicalWorkbenchJson({format:DIRECTOR_PORTABLE_SOURCE_FORMAT,exportId,snapshot:output.snapshot,original}))
  const sha256=createHash('sha256').update(bytes).digest('hex'), id=`${sha256}.txt`
  return {bytes,content:{id,sha256,sizeBytes:bytes.length,mimeType:'text/plain',contentKind:'text',relativePath:`blobs/${id}`,
    originalName:'Scene.txt',createdAt:output.createdAt}}
}
export function validateFrozenScenes(bundle:PortableProjectBundle,directors?:ProjectFileDirectors) {
  for(const input of bundle.inputs) if(input.kind==='scene') {
    const {content}=frozen(directors,input.inputId)
    if(input.descriptor.inputId!==input.inputId||input.descriptor.sourceKind!=='director_scene'||input.descriptor.schemaVersion!==1||
        input.content.kind!=='managed'||input.content.contentId!==content.id||input.content.sha256!==content.sha256||
        input.content.sizeBytes!==content.sizeBytes||input.content.mimeType!==content.mimeType)throw unsupported()
  }
}
// Copies use the remapped render and scene-local IDs from the new sidecar.
// Never write temporary material records into the source project to do this.
export function copyFrozenScenes(bundle:PortableProjectBundle,directors?:ProjectFileDirectors) {
  const originals:InlineProjectOriginal[]=[]
  const inputs=bundle.inputs.map(input=>{
    if(input.kind!=='scene')return input
    const source=frozen(directors,input.inputId)
    originals.push(source)
    const {id:contentId,sha256,sizeBytes,mimeType}=source.content
    return {...input,descriptor:{...input.descriptor,inputId:input.inputId},content:{kind:'managed' as const,contentId,sha256,sizeBytes,mimeType}}
  })
  return {inputs,originals}
}

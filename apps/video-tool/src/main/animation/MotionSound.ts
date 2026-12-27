import { mkdir, mkdtemp, lstat, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AnimationError, animationIdentity } from '../../shared/animation/model'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { managedContentUrl } from '../workbench/library/ManagedContentStore'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { validateNativeDomainSchema } from '../creative/tools/CreativeDomainToolContract'
import { soundFields } from '../creative/tools/NativeMotionAgent'

/** Discovery grants no rights to use an original. Keep the original selection
 * intact for a later, independently authorized edit or animation import. */
export async function soundSearch(library: WorkbenchLibraryService, query: Readonly<{search?:string;cursor?:string;limit?:number}>) {
  const page = await library.list({...query,scope:{kind:'local'},category:'audio',trash:false,recursive:true,limit:query.limit??12})
  const items = []
  for (const {entry, placement} of page.items) {
    if (entry.source.kind!=='managed_file' || entry.contentKind!=='audio' || placement.scope.kind!=='local' || placement.deletedAt) continue
    const original = await library.managed.resolve(entry.source.fileId).catch(()=>undefined)
    if (!original || original.content.contentKind!=='audio') continue
    const selection = {entryId:entry.id,placementId:placement.id,expectedEntryRevision:entry.revision,expectedPlacementRevision:placement.revision}
    items.push({selection,title:entry.title,source:'managed_file',rights:'unconfirmed',contentId:original.content.id,sha256:original.content.sha256,
      ...(entry.durationMs!==undefined ? {durationMs:entry.durationMs} : {})})
  }
  return {items,...(page.nextCursor ? {nextCursor:page.nextCursor} : {})}
}

export type SoundRecipe = Readonly<{
  title: string; durationMs: number; seed?: number
  events: readonly Readonly<{
    startMs: number; durationMs: number; shape: 'sine' | 'triangle' | 'noise'
    hz: number; endHz?: number; gain: number; fadeInMs?: number; fadeOutMs?: number
  }>[]
}>

export function synthesizeSound(recipe: SoundRecipe) {
  validateNativeDomainSchema({type:'object',properties:soundFields,required:['title','durationMs','events'],additionalProperties:false}, recipe)
  if (!recipe.title.trim() || /[\\/:*?"<>|\x00-\x1f]/u.test(recipe.title))
    throw new AnimationError('animation_sound_invalid', 'Choose a valid sound title without file separators.')
  // Bound the sum of overlapped voices, not just the duration of the final mix.
  if (recipe.events.reduce((sum,event)=>sum+event.durationMs,0)>120000)
    throw new AnimationError('animation_sound_invalid','Split the soundtrack into separate stems.')
  const sampleRate = 48000 as const, samplesPerMs = 48
  const mix = new Float32Array(recipe.durationMs * samplesPerMs)
  let seed = recipe.seed ?? 1
  for (const event of recipe.events) {
    const n = event.durationMs * samplesPerMs, start = event.startMs * samplesPerMs
    const attack = (event.fadeInMs ?? Math.min(5,event.durationMs / 4)) * samplesPerMs
    const release = (event.fadeOutMs ?? Math.min(30,event.durationMs / 4)) * samplesPerMs
    if (start+n > mix.length || attack+release > n)
      throw new AnimationError('animation_sound_invalid','Keep every cue and its fades within the requested duration.')
    let phase = 0, filtered = 0
    for (let i=0;i<n;i++) {
      const frequency = event.hz + ((event.endHz ?? event.hz)-event.hz) * i / (n-1)
      const volume = event.gain * Math.min(1,i/Math.max(1,attack),(n-1-i)/Math.max(1,release))
      let value: number
      if (event.shape === 'noise') {
        seed = (Math.imul(seed,1664525)+1013904223) >>> 0
        filtered += (1-Math.exp(-2*Math.PI*frequency/sampleRate)) * (seed/2147483648-1-filtered)
        value = filtered
      } else value = event.shape === 'triangle' ? 1 - 4 * Math.abs(phase-0.5) : Math.sin(2*Math.PI*phase)
      mix[start+i] = mix[start+i]! + volume * value
      phase = (phase+frequency/sampleRate)%1
    }
  }
  let peak = 0
  for (const sample of mix) peak = Math.max(peak,Math.abs(sample))
  if (!Number.isFinite(peak) || peak < 0.0001 || peak > 1)
    throw new AnimationError('animation_sound_level_invalid','The mix is silent or clipping. Adjust the gain of individual cues.')
  const bytes = Buffer.alloc(44+mix.length*2)
  bytes.write('RIFF',0); bytes.writeUInt32LE(bytes.length-8,4); bytes.write('WAVEfmt ',8)
  bytes.writeUInt32LE(16,16); bytes.writeUInt16LE(1,20); bytes.writeUInt16LE(1,22)
  bytes.writeUInt32LE(sampleRate,24); bytes.writeUInt32LE(sampleRate*2,28)
  bytes.writeUInt16LE(2,32); bytes.writeUInt16LE(16,34); bytes.write('data',36)
  bytes.writeUInt32LE(mix.length*2,40)
  for (let i=0;i<mix.length;i++) bytes.writeInt16LE(Math.round(mix[i]!*32767),44+i*2)
  return {bytes,peak,sampleRate}
}

export async function publishSound(library: WorkbenchLibraryService, directory: string, operationId: string, recipe: SoundRecipe) {
  animationIdentity(operationId)
  const {bytes,peak,sampleRate} = synthesizeSound(recipe)
  await library.initialize()
  return withContentPublication(library.dependencies.dataDirectory, async () => {
    await mkdir(directory,{recursive:true})
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new AnimationError('animation_directory_invalid','The sound directory is unsafe.')
    const scratch = await mkdtemp(join(directory,'sound-')), file = join(scratch,'stem.wav')
    try {
      await writeFile(file,bytes,{flag:'wx'})
      const {content} = await library.managed.importFile(file,{ownerOperationId:'animation-sound:'+operationId,expectedKind:'audio',originalName:recipe.title+'.wav'})
      const previewUrl = managedContentUrl(content.id)
      const [item] = await library.dependencies.store.workbench({type:'syncSources',input:{sources:[{
        creativeOutput:true, source:{kind:'managed_file',fileId:content.id}, contentKind:'audio', title:recipe.title,createdAt:content.createdAt,
        metadata:{availability:'available',mimeType:content.mimeType,sizeBytes:content.sizeBytes,durationMs:recipe.durationMs,previewUrl},
        placements:[{scope:{kind:'local'},folderId:null}],
      }]}})
      const placement = item?.placements.find(p=>p.scope.kind==='local'&&!p.deletedAt)
      if (!item || !placement) throw new AnimationError('animation_publication_failed','The sound was stored but its library selection is unavailable.')
      const selection = {entryId:item.entry.id,placementId:placement.id,expectedEntryRevision:item.entry.revision,expectedPlacementRevision:placement.revision}
      library.notifyContentPublished()
      return {entryId:item.entry.id,contentId:content.id,sha256:content.sha256,previewUrl,selection,
        durationMs:recipe.durationMs,peak,sampleRate,origin:'procedural' as const,recipe}
    } finally {
      await unlink(file).catch(()=>{})
      await rmdir(scratch).catch(()=>{})
    }
  })
}

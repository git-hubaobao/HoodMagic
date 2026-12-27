import { freezeDirectorRender, parseDirectorRenderSnapshot } from '../../workbench/director/DirectorSnapshots'
import { applyTimelineToCamera, applyTimelineToObject, timelineCameraId } from '../../../renderer/src/features/director/agentic/editor/timeline/animationTimeline'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createCanvas, Image } from '@napi-rs/canvas'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationCompilation, AnimationContent, AnimationDocument, AnimationPreview, AnimationRender } from '../../../shared/animation/contracts'
import type { CreativeToolReceipt } from '../../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../../shared/nativeTools/contracts'
import type { NativeMcpClientBinding } from '../../../shared/nativeTools/mcp'
import type { DirectorScene } from '../../../shared/workbench/director'
import { evaluateDirectorCamera, evaluateDirectorObjectPosition } from '../../../shared/workbench/directorMath'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createAnimationManagedAssets } from '../../animation/AnimationManagedAssets'
import { AnimationService } from '../../animation/AnimationService'
import { animationPage } from '../../animation/animationPage'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { DirectorSceneService } from '../../workbench/director/DirectorSceneService'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import type { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const output = resolve('../../output/creative-native-authoring-2026-11-19/director-animation-main')

function silentWav() {
  const wav = Buffer.alloc(44 + 160)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(160, 40)
  return wav
}

async function proof(name: string, value: Record<string, unknown>) {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, name + '.json'), JSON.stringify({ status: 'Passed', contractVersion: NATIVE_TOOL_CONTRACT_VERSION,
    boundary: 'Actual production Harness external admission, operation journal, native Main services, SQLite files and managed WAV/PNG originals. Compiler is real TypeScript. Preview executes the unchanged production animationPage script in a bounded VM with real native Canvas2D/Image pixels and a minimal document fixture; it is not Electron rendering or model observation. No model, provider, network, upload, paid request or fabricated business receipt.', ...value }, null, 2))
}

async function fixture() {
  const parent = resolve('../../tmp/creative-native-tools-2026-11-12/director-animation-edit-chains'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), databasePath = join(directory, 'generation.sqlite')
  const repository = new SqliteGenerationRepository(databasePath); cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(join(directory, 'data.json')); await data.read()
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No dialog, model, network, supplier, upload or paid call is permitted in this native edit-chain fixture.') })
  const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
  const library = new WorkbenchLibraryService({ dataDirectory: directory, store: repository, readData: () => data.readStrict(), transactData: update => data.transact(update),
    listCloudConnections: async () => [], listControlledArtifacts: async () => [...await repository.listControlledArtifacts()], getTextItem: async () => undefined,
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog })
  cleanup.push(() => library.dispose()); await library.initialize()
  const projects = new CreativeProjectService(repository, data), scenes = new DirectorSceneService(repository, () => {})
  const rendered: { frame: number; sourceHash: string; pngHash: string }[] = [], disposed: string[] = []
  const animation = new AnimationService({ persistence: { execute: input => repository.workbench({ type: 'animationCall', input }) },
    assets: createAnimationManagedAssets({ library, store: repository, dialog, dataDirectory: directory }), directory: join(directory, 'animations'),
    // The only environment fixture is the document host. All authored source,
    // transforms, keyframe interpolation, managed image decoding and Canvas2D
    // drawing are executed by the production animationPage script.
    createFrames: async (content, javascript, assets, signal) => {
      const canvas = createCanvas(content.width, content.height), context = canvas.getContext('2d')
      const realm = { Image, document: { getElementById: (id: string) => { expect(id).toBe('frame'); return canvas }, fonts: { ready: Promise.resolve() } } } as {
        Image: typeof Image; document: unknown; __hoodAnimationReady?: Promise<void>; __hoodAnimationFrame?: (index: number) => Promise<{ frame: number; width: number; height: number }>
      }
      const originals = assets.map(({id, mimeType, bytes}) => ({id, mimeType, dataUrl: `data:${mimeType};base64,${Buffer.from(bytes).toString('base64')}`}))
      const html = animationPage(content, javascript, originals), script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'))
      runInNewContext(script, realm, { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } })
      await realm.__hoodAnimationReady
      return { frame: async index => {
        signal.throwIfAborted(); expect(await realm.__hoodAnimationFrame!(index)).toMatchObject({ frame: index, width: content.width, height: content.height })
        const png = canvas.toBuffer('image/png'), rgba = context.getImageData(0, 0, content.width, content.height).data
        rendered.push({ frame: index, sourceHash: sha(Buffer.from(content.source)), pngHash: sha(png) })
        return { png, rgba: new Uint8Array(rgba) }
      }, dispose: async () => { disposed.push(content.title) } }
    },
  })
  cleanup.push(() => animation.dispose())
  const workflows = new WorkflowRepository({ dataDirectory: directory, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const core = { readVideoToolData: () => data.readStrict(), getVideoToolDataStore: () => data, getVideoToolDataDir: () => directory,
    getWorkbenchLibraryService: () => library, getDirectorRuntime: () => ({ scenes, api: {
      createDirectorScene: scenes.create.bind(scenes), getDirectorScene: scenes.get.bind(scenes), saveDirectorScene: scenes.save.bind(scenes),
      listDirectorScenes: scenes.list.bind(scenes), listDirectorVersions: scenes.versions.bind(scenes), restoreDirectorVersion: scenes.restoreVersion.bind(scenes),
    } }),
  } as unknown as MainCoreRuntime
  const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => workflows } as unknown as MainWorkflowRuntime, projects, chatText: {} as ChatTextService })
  const harness = new CreativeHarnessService({ projects, directory: join(directory, 'creative'), ports, animation,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden })
  cleanup.push(() => harness.close())
  const created = await projects.createProject({ operationId: 'create-project', title: 'Director and animation real native edits', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const binding: NativeMcpClientBinding = { clientId: 'explicit-local-edit-client', ...created, revision: 1 }
  await projects.commit('grant-local-edit-client', {}, [{ kind: 'operation', id: binding.clientId, projectId: created.projectId, expectedRevision: 0,
    value: { kind: 'native_mcp_client', name: 'Local native edit-chain fixture', projectId: created.projectId, sessionId: created.sessionId, credentialId: 'fixture-only', revoked: false } }], null)
  const receipts: CreativeToolReceipt[] = []
  const call = async <T>(name: string, args: Record<string, unknown>, operationId: string): Promise<T> => {
    const receipt = await harness.executeExternalTool(binding, { name, args, operationId }); receipts.push(receipt); return receipt.result as T
  }
  const reopen = () => { const reopened = new SqliteGenerationRepository(databasePath); cleanup.push(() => reopened.close()); return reopened }
  return { directory, repository, projects, scenes, animation, library, harness, created, call, forbidden, rendered, disposed, receipts, reopen }
}


describe('B11 and B13 actual native semantic editing chains', () => {
  it('persists an Agent-built native mesh and motion alongside a legacy prop',async()=>{
    const f=await fixture()
    const first=await f.call<DirectorScene>('director_create',{title:'Solid',editor:'agentic'},'solid-create')
    const sceneId=first.id
    const stand={type:'desk_add',key:'stand',kind:'box',solid:true,scale:[2,.5,2],bevel:.06,holeRadius:.25}
    const edit=(edits:unknown[],op:string)=>f.call<DirectorScene>('director_edit',{sceneId,expectedRevision:1,edits},op)
    await expect(edit([{...stand,holeRadius:2}],'bad-hole')).rejects.toMatchObject({outcome:'not_executed'})
    const saved=await edit([stand,{type:'desk_move',objectId:'stand',points:[{timeSec:0,position:[0,0,0]},{timeSec:1,position:[1,0,0]}]}],'good-stand')
    expect(saved.revision).toBe(2)
    const current=await f.scenes.get(sceneId)
    const prop=current.content.desk!.project.objects.find(o=>o.name==='stand')!
    expect(prop.solid?.triangles.length).toBeGreaterThan(108)
    expect(prop.solid?.source).toContain('cut(cyl(')
    expect(prop.solid?.version).toBe('hoodmagic-solid/1')
    expect(prop.transform.scale).toEqual([1,1,1])
    expect(await f.reopen().workbench({type:'getDirectorScene',input:{sceneId}})).toEqual(current)
    // A saved prop remains authoritative even when its GLB digest predates native modeling.
    const legacy = {version:'sculta 0.4.7',source:'model = box(1,1,1)',sha256:'c'.repeat(64),triangles:[0,0,0,1,0,0,0,1,0]}
    prop.solid = legacy
    await f.scenes.save({sceneId,expectedRevision:2,operationId:'legacy-snapshot',content:current.content})
    await f.call<DirectorScene>('director_edit',{sceneId,expectedRevision:3,edits:[{...stand,key:'second'},{type:'desk_add',key:'plate',kind:'program',source:'base = box(1,1,0.2) | cut(cyl(0.1,1)) | color(1,0,0)'}]},'add-second')
    const mixed=await f.scenes.get(sceneId)
    expect(mixed.content.desk!.project.objects.find(o=>o.name==='stand')?.solid).toEqual(legacy)
    const plate = mixed.content.desk!.project.objects.find(o=>o.name==='plate')?.solid
    expect(plate?.colors?.[0]).toBe(0xff0000)
    expect(plate?.version).toBe('hoodmagic-solid/2')
    expect(mixed.content.desk!.project.objects.find(o=>o.name==='second')?.solid?.version).toBe('hoodmagic-solid/1')
    expect(await f.reopen().workbench({type:'getDirectorScene',input:{sceneId}})).toEqual(mixed)
    const objectId = mixed.content.desk!.project.objects.find(o=>o.name==='plate')!.id
    const update = (source:string,op:string) => f.call<DirectorScene>('director_edit',{sceneId,expectedRevision:mixed.revision,
      edits:[{type:'desk_update',objectId,source}]},op)
    await expect(update('broken = invalid(', 'invalid-program')).rejects.toMatchObject({outcome:'not_executed'})
    await update('plate = box(2,1,0.1)', 'update-program')
    const revised = await f.scenes.get(sceneId)
    expect(revised.content.desk!.project.objects.find(o=>o.id===objectId)?.solid?.source).toBe('plate = box(2,1,0.1)')
  })
  it('saves custom architecture, a turned vessel and a curved rail in one Agent edit',async()=>{
    const {archProfile,vaseProfile,railSection,curvedRail}=await import('../../../shared/workbench/modelProfiles')
    const f=await fixture()
    const scene=await f.call<DirectorScene>('director_create',{title:'Courtyard',editor:'agentic'},'profile-create')
    const edits=[
      {type:'desk_add',key:'arch',kind:'extrude',scale:[3,4,.5],profile:archProfile},
      {type:'desk_add',key:'vase',kind:'revolve',scale:[1,1.6,1],profile:vaseProfile,position:[2,0,0]},
      {type:'desk_add',key:'rail',kind:'sweep',scale:[4,1.5,1],profile:railSection,rail:curvedRail}
    ]
    const submit=(operations:unknown[],key:string)=>f.call('director_edit',{sceneId:scene.id,expectedRevision:1,edits:operations},key)
    await expect(submit([edits[0],{...edits[1],profile:[[1,1],[.5,0],[.8,1]]}],'bad-profile')).rejects.toMatchObject({outcome:'not_executed'})
    await submit(edits,'make-courtyard')
    const saved=await f.scenes.get(scene.id)
    expect(saved.revision).toBe(2)
    const models=saved.content.desk!.project.objects.filter(o=>o.solid)
    expect(models).toHaveLength(3)
    for(const [index,model] of models.entries()){
      const mesh=model.solid!
      expect(mesh.triangles.length).toBeGreaterThan(108)
      expect(mesh.source).toContain(edits[index]!.kind)
      for(const axis of [0,1,2]){
        const values=mesh.triangles.filter((_,i)=>i%3===axis)
        expect(Math.max(...values)-Math.min(...values)).toBeCloseTo(edits[index]!.scale[axis]!,3)
        if(axis===1)expect(Math.min(...values)).toBeCloseTo(0)
      }
    }
    expect(await f.reopen().workbench({type:'getDirectorScene',input:{sceneId:scene.id}})).toEqual(saved)
  })
  it('edits the visible desk atomically, survives reopening and samples 144 frames with a moving subject and exact cut',async()=>{
    const f=await fixture()
    const first=await f.call<DirectorScene>('director_create',{title:'Street',editor:'agentic'},'street-1')
    const sceneId=first.id
    const edits=[
      {type:'desk_add',key:'road',kind:'box',scale:[8,.03,20],color:'#3A4050'},
      {type:'desk_add',key:'lamp',kind:'cylinder',position:[3,0,0],scale:[.15,3,.15]},
      {type:'desk_add',key:'light',kind:'sphere',position:[3,3.6,0],scale:[.5,.5,.5],color:'#FFEBAA'},
      {type:'desk_move',objectId:'char_default_a',motion:'walk',points:[{timeSec:0,position:[0,0,0]},{timeSec:6,position:[3,0,0]}]},
      {type:'desk_shot',objectId:'cam_object_1',move:'orbit',degrees:180,startSec:0,endSec:4,subjectId:'char_default_a'},
      {type:'desk_add',key:'near',kind:'camera',position:[0,1.2,4]},
      {type:'desk_shot',objectId:'near',move:'push',startSec:4,endSec:6,distance:.5,subjectId:'char_default_a'},
      {type:'desk_timeline',fps:24,durationSec:6,cuts:[{firstFrame:0,objectId:'cam_object_1'},{firstFrame:96,objectId:'near'}]}
    ]
    const data={sceneId,expectedRevision:1,edits}
    const saved=await f.call<DirectorScene>('director_edit',data,'street-2')
    expect(saved.revision).toBe(2)
    expect(await f.call('director_edit',data,'street-2')).toEqual(saved)
    expect(JSON.stringify(saved)).not.toContain('keyframes":[{"id":"track-')
    const current=await f.scenes.get(sceneId)
    expect(await f.reopen().workbench({type:'getDirectorScene',input:{sceneId}})).toEqual(current)
    const snapshot=freezeDirectorRender(current,{sceneId,expectedRevision:2,operationId:'street-render',shotId:'timeline',kind:'video',spec:{resolution:'720p',fps:24,aspect:'16:9'}})
    expect(snapshot.frameCount).toBe(144)
    const p=parseDirectorRenderSnapshot(snapshot).scene.desk!.project
    for(let i=0;i<144;i++){
      const at=i/24, id=timelineCameraId(p.timeline,at,p.activeCameraId)
      expect(id).toBe(p.cameras[i<96?0:1]!.id)
      const camera=applyTimelineToCamera(p.cameras.find(c=>c.id===id)!,p.objects.find(o=>o.linkedCameraId===id),p.timeline,at,p.objects)
      const actor=applyTimelineToObject(p.objects[0]!,p.timeline,at)
      expect(camera.target[0]).toBeCloseTo(actor.transform.position[0])
      expect(camera.target[1]).toBeCloseTo(1.05)
    }
    await expect(f.call('director_edit',{sceneId,expectedRevision:2,edits:[{type:'slow_push_in',shotId:current.content.activeShotId}]},'street-3')).rejects.toMatchObject({outcome:'not_executed'})
    await expect(f.call('director_edit',data,'street-4')).rejects.toMatchObject({outcome:'not_executed'})
    p.objects[1]!.locked=true
    const locked=await f.scenes.save({sceneId,expectedRevision:2,operationId:'human-lock',content:{...current.content,desk:{...current.content.desk!,project:p}}})
    await expect(f.call('director_edit',{sceneId,expectedRevision:3,edits:edits.slice(2,5)},'street-5')).rejects.toMatchObject({outcome:'not_executed'})
    expect(await f.scenes.get(sceneId)).toEqual(locked)
  })
  it('persists Main-issued geometry/camera/keyframes and protects a later human revision against stale Director edits', async () => {
    const f = await fixture(), first = await f.call<DirectorScene>('director_create', { title: 'Native editable Director scene' }, 'director-create')
    const populated = await f.call<DirectorScene>('director_edit', { sceneId: first.id, expectedRevision: first.revision, edits: [{ type: 'add_object', kind: 'sphere', language: 'en' }, { type: 'add_camera' }] }, 'director-add-native-objects')
    const object = populated.content.objects.find(value => !first.content.objects.some(prior => prior.id === value.id))!
    const camera = populated.content.cameras.find(value => !first.content.cameras.some(prior => prior.id === value.id))!
    expect(object).toMatchObject({ kind: 'sphere', name: 'Sphere' }); expect(camera.id).not.toBe(first.content.cameras[0]!.id)
    const input = { sceneId: first.id, expectedRevision: populated.revision, edits: [
      { type: 'change_object', objectId: object.id, patch: { name: 'Editable blue sphere', position: [2, 1, 0], scale: [2, 1, 1], color: '#2244ff' } },
      { type: 'set_position_keyframe', objectId: object.id, frame: 0, position: [2, 1, 0] },
      { type: 'set_position_keyframe', objectId: object.id, frame: 60, position: [4, 1, 0] },
      { type: 'change_camera', cameraId: camera.id, patch: { name: 'Native tracked camera', sensorWidthMm: 50, interpolation: 'linear' } },
      { type: 'bind_target', cameraId: camera.id, objectId: object.id, frame: 30, offset: [0, 1, 0] },
      { type: 'set_camera_keyframe', cameraId: camera.id, frame: 30, patch: { position: [4, 2, 3], focalLengthMm: 50 } },
      { type: 'move_camera_keyframe', cameraId: camera.id, from: 30, to: 45 },
    ] }
    const edited = await f.call<DirectorScene>('director_edit', input, 'director-edit-geometry-camera-tracks')
    expect(edited.revision).toBe(populated.revision + 1)
    const savedObject = edited.content.objects.find(value => value.id === object.id)!, savedCamera = edited.content.cameras.find(value => value.id === camera.id)!
    expect(savedObject).toMatchObject({ name: 'Editable blue sphere', scale: [2, 1, 1], color: '#2244ff', positionKeys: [{ frame: 0, position: [2, 1, 0] }, { frame: 60, position: [4, 1, 0] }] })
    expect(evaluateDirectorObjectPosition(savedObject, 30)).toEqual([3, 1, 0])
    expect(savedCamera).toMatchObject({ sensorWidthMm: 50, interpolation: 'linear', targetObjectId: object.id })
    expect(savedCamera.keyframes.map(value => value.frame)).toEqual([0, 45, 119])
    expect(evaluateDirectorCamera(savedCamera, 45, edited.content)).toMatchObject({ position: [4, 2, 3], focalLengthMm: 50, target: [3.5, 2, 0] })
    const human = await f.scenes.save({ operationId: 'human-director-save', sceneId: first.id, expectedRevision: edited.revision, content: { ...edited.content, title: 'Human native continuation retained' } })
    await expect(f.call('director_edit', { ...input, expectedRevision: edited.revision }, 'director-stale-after-human')).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(await f.scenes.get(first.id)).toEqual(human)
    expect(await f.call<DirectorScene>('director_edit', input, 'director-edit-geometry-camera-tracks')).toEqual(edited)
    expect(await f.scenes.get(first.id)).toEqual(human)
    const versions = await f.call<DirectorScene[]>('director_versions', { sceneId: first.id }, 'director-read-versions')
    expect(versions.map(value => value.revision)).toEqual([4, 3, 2, 1])
    expect(await f.reopen().workbench({ type: 'getDirectorScene', input: { sceneId: first.id } })).toEqual(human)
    expect(await f.harness.gates.list(f.created.projectId)).toEqual([]); expect(f.forbidden).not.toHaveBeenCalled()
    await proof('b11-director-edit-chain', { profile: f.directory, ...f.created, sceneId: first.id, original: first, edited, human, versionRevisions: versions.map(value => value.revision), staleWrite: 'Rejected with no effect; current human content retained', receipts: f.receipts, noUnknownGate: true, realModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' })
  })

  it('saves complete animation source/parameters/layers/tracks, compiles diagnostics and observes actual bounded preview pixels without overwriting later human edits', async () => {
    const f = await fixture(), first = await f.call<AnimationDocument>('animation_create', { title: 'Native edited animation', template: 'title', width: 32, height: 24, frameCount: 10 }, 'animation-create')
    const wav = silentWav()
    const png = await sharp({ create: { width: 4, height: 4, channels: 4, background: '#00ff00' } }).png().toBuffer()
    const assets = []
    for (const [id, name, bytes] of [['managed-audio', 'track.wav', wav], ['managed-picture', 'picture.png', png]] as const) {
      const file = join(f.directory, name); await writeFile(file, bytes)
      const original = (await f.library.managed.importFile(file)).content
      assets.push({ id, contentId: original.id, sha256: original.sha256, mimeType: original.mimeType, name })
    }
    const base = { visible: true, startFrame: 0, endFrame: 10, transform: { x: 4, y: 12, scale: 1, rotation: 0, opacity: 1 }, text: '', color: '#ff0000', width: 8, height: 8, fontSize: 8, keyframes: {} }
    const content: AnimationContent = { ...first.content, title: 'Authored native source and tracks', seed: 37, background: '#000000',
      source: 'function render(context: AnimationContext) { context.ctx.fillStyle = String(context.values.accent); context.ctx.fillRect(0, 0, Number(context.values.size), 4); }',
      parameters: [{ key: 'accent', label: 'Code color', type: 'color', default: '#ff00ff' }, { key: 'size', label: 'Code width', type: 'number', default: 2, min: 1, max: 8 }], values: { accent: '#0000ff', size: 4 },
      layers: [
        { ...base, id: 'moving-shape', name: 'Authored keyframed shape', kind: 'shape', keyframes: { x: [{ frame: 0, value: 4, easing: 'linear' }, { frame: 9, value: 24, easing: 'linear' }] } },
        { ...base, id: 'managed-image', name: 'Managed image layer', kind: 'image', assetId: 'managed-picture', width: 4, height: 4, transform: { ...base.transform, x: 16, y: 20 } },
        { ...base, id: 'authored-code', name: 'Actual authored source layer', kind: 'code' },
      ], assets, audio: [{ id: 'managed-track', assetId: 'managed-audio', startFrame: 2, trimStartSeconds: 0.002, durationFrames: 7, volume: 0.4 }],
    }
    const saved = await f.call<AnimationDocument>('animation_save', { animationId: first.id, expectedRevision: first.revision, content }, 'animation-save-full-content')
    expect(saved.content).toEqual(content)
    const compilation = await f.call<AnimationCompilation>('animation_compile', { animationId: saved.id, expectedRevision: saved.revision }, 'animation-compile')
    expect(compilation.ok).toBe(true); expect(compilation.diagnostics).toEqual([]); expect(compilation.javascript).toContain('context.values.accent')
    const previews: { animationId: string; revision: number; frame: number; sourceHash: string; pngHash: string; file: string }[] = []
    const pixel = (bytes: Uint8Array, x: number, y: number) => [...bytes.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 4)]
    for (const frame of [0, 9]) {
      const preview = await f.call<AnimationPreview>('animation_preview', { animationId: saved.id, expectedRevision: saved.revision, frame }, `animation-preview-${frame}`)
      expect(preview).toMatchObject({ animationId: saved.id, revision: saved.revision, frame, sourceHash: compilation.sourceHash })
      const bytes = Buffer.from(preview.dataUrl.slice(preview.dataUrl.indexOf(',') + 1), 'base64'), decoded = await sharp(bytes).ensureAlpha().raw().toBuffer()
      expect(pixel(decoded, 1, 1)).toEqual([0, 0, 255, 255]); expect(pixel(decoded, 16, 20)).toEqual([0, 255, 0, 255])
      expect(pixel(decoded, frame === 0 ? 4 : 24, 12)).toEqual([255, 0, 0, 255])
      expect(pixel(decoded, frame === 0 ? 24 : 4, 12)).toEqual([0, 0, 0, 255])
      await mkdir(output, { recursive: true }); const file = join(output, `b13-animation-frame-${frame}.png`); await writeFile(file, bytes)
      previews.push({ animationId: preview.animationId, revision: preview.revision, frame, sourceHash: preview.sourceHash, pngHash: sha(bytes), file })
    }
    expect(f.rendered.map(value => value.frame)).toEqual([0, 9])
    await expect(f.call('animation_preview', { animationId: saved.id, expectedRevision: saved.revision, frame: 10 }, 'animation-preview-out-of-bounds')).rejects.toMatchObject({
      code: 'animation_frame_invalid', outcome: 'not_executed',
      diagnostics: [expect.objectContaining({ path: '$.frame', effect: 'none', recovery: 'after_correction' })],
    })
    expect(f.rendered).toHaveLength(2)
    const audio = await f.animation.readAudio({ animationId: saved.id, expectedRevision: saved.revision, assetId: 'managed-audio' })
    expect(audio.bytes).toEqual(new Uint8Array(wav)); expect(sha(audio.bytes)).toBe(assets[0]!.sha256); expect(Object.keys(audio)).not.toContain('path')
    const broken = await f.call<AnimationDocument>('animation_save', { animationId: saved.id, expectedRevision: saved.revision, content: { ...saved.content, source: 'function render(context: AnimationContext) { const = ; }' } }, 'animation-save-broken-source')
    const diagnosis = await f.call<AnimationCompilation>('animation_compile', { animationId: broken.id, expectedRevision: broken.revision }, 'animation-read-real-compile-diagnostics')
    expect(diagnosis.ok).toBe(false); expect(diagnosis.diagnostics.length).toBeGreaterThan(0)
    expect(diagnosis.diagnostics[0]).toMatchObject({ line: 1, column: expect.any(Number), code: expect.any(Number), message: expect.any(String) })
    await expect(f.call('animation_preview', { animationId: broken.id, expectedRevision: broken.revision, frame: 0 }, 'animation-broken-preview')).rejects.toBeDefined()
    await f.animation.dispose()
    expect(f.disposed).toHaveLength(1)
    expect(f.rendered).toHaveLength(2)
    const human = await f.animation.save({ operationId: 'human-animation-save', animationId: saved.id, expectedRevision: broken.revision, content: { ...saved.content, title: 'Human continued native animation', values: { ...saved.content.values, accent: '#ffff00' } } })
    await expect(f.call('animation_save', { animationId: saved.id, expectedRevision: broken.revision, content: broken.content }, 'animation-stale-after-human')).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(await f.animation.get(saved.id)).toEqual(human)
    expect(await f.reopen().workbench({ type: 'animationCall', input: { type: 'get', input: { animationId: human.id } } })).toEqual(human)
    expect((await f.animation.versions(saved.id)).map(value => value.revision)).toEqual([4, 3, 2, 1])
    expect(await f.harness.gates.list(f.created.projectId)).toEqual([]); expect(f.forbidden).not.toHaveBeenCalled()
    await proof('b13-animation-edit-compile-preview-chain', { profile: f.directory, ...f.created, animationId: saved.id, saved, human, compilation, diagnosis, previews,
      audio: { assetId: audio.assetId, contentId: audio.contentId, sha256: sha(audio.bytes), bytes: audio.bytes.byteLength, track: saved.content.audio[0], heardByModel: false },
      sourceAndParameterPixelsVerified: true, nativeImagePixelsVerified: true, keyframedPositionsVerified: true, invalidFrameNeverRendered: true, receipts: f.receipts.map(value => value.tool === 'animation_preview' ? { ...value, result: previews.find(preview => preview.frame === (value.result as AnimationPreview).frame) } : value),
      realModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' })
  }, 30000)

  it('pushes only the saved selected shot, merges newer scenery, and rejects a newer target keyframe', async () => {
    const f = await fixture(), first = await f.call<DirectorScene>('director_create', { title: 'Selected shot fixture' }, 'shot-create')
    const target = await f.call<DirectorScene>('director_edit', { sceneId: first.id, expectedRevision: first.revision, edits: [{ type: 'add_object', kind: 'sphere' }, { type: 'add_camera' }] }, 'shot-setup')
    const base = await f.call<DirectorScene>('director_read', { sceneId: first.id }, 'shot-read')
    expect(base).toEqual(target)
    const shot = base.content.shots.find(item => item.id === base.content.activeShotId)!
    expect(shot.id).not.toBe(first.content.activeShotId)
    const camera = base.content.cameras.find(item => item.id === shot.cameraId)!
    const request = { sceneId: base.id, expectedRevision: base.revision, edits: [{ type: 'slow_push_in', shotId: shot.id }] }
    await expect(f.call('director_edit', { ...request, edits: [{ type: 'slow_push_in', shotId: first.content.activeShotId }] }, 'shot-wrong-target')).rejects.toMatchObject({ outcome: 'not_executed' })
    const human = await f.scenes.save({ operationId: 'shot-human-scenery', sceneId: base.id, expectedRevision: base.revision, content: {
      ...base.content, objects: base.content.objects.map(item => item.kind === 'sphere' ? { ...item, name: 'Human changed scenery' } : item),
    } })
    const edited = await f.call<DirectorScene>('director_edit', request, 'shot-push')
    const moved = edited.content.cameras.find(item => item.id === camera.id)!
    expect(edited.revision).toBe(human.revision + 1)
    expect(edited.content).toEqual({ ...human.content, cameras: human.content.cameras.map(item => item.id === camera.id ? moved : item) })
    const start = camera.keyframes[0]!, end = moved.keyframes.at(-1)!
    expect(moved.keyframes[0]).toEqual(start)
    const middle = evaluateDirectorCamera(moved, Math.floor((start.frame + end.frame) / 2), edited.content)
    expect(end.position).not.toEqual(start.position)
    for (const [axis, value] of end.position.entries()) {
      expect(value).toBeCloseTo(start.position[axis]! + 0.15 * (start.target[axis]! - start.position[axis]!))
      expect(middle.position[axis]).toBeCloseTo((start.position[axis]! + value) / 2, 1)
    }
    const continued = await f.scenes.save({ operationId: 'shot-human-camera', sceneId: edited.id, expectedRevision: edited.revision, content: {
      ...edited.content, cameras: edited.content.cameras.map(item => item.id !== camera.id ? item : { ...item, keyframes: item.keyframes.map(key => ({ ...key, focalLengthMm: 52 })) }),
    } })
    await expect(f.call('director_edit', request, 'shot-stale-target')).rejects.toMatchObject({ code: 'director_scene_conflict', outcome: 'not_executed' })
    expect(await f.call('director_edit', request, 'shot-push')).toEqual(edited)
    expect(await f.call('director_read', { sceneId: edited.id }, 'shot-read-human')).toEqual(continued)
    const reopened = new DirectorSceneService(f.reopen(), () => {})
    const loaded = await reopened.get(edited.id)
    expect(loaded).toEqual(continued)
    expect(loaded.content.activeShotId).toBe(shot.id)
    const loadedCamera = loaded.content.cameras.find(item => item.id === shot.cameraId)!
    expect(evaluateDirectorCamera(loadedCamera, end.frame, loaded.content)).toMatchObject({ position: end.position, focalLengthMm: 52 })
    expect((await reopened.versions(edited.id)).map(item => item.revision)).toEqual([5, 4, 3, 2, 1])
    expect(f.forbidden).not.toHaveBeenCalled()
    await proof('section4-director-selected-shot', { sceneId: edited.id, shotId: shot.id, cameraId: camera.id, revisions: { base: base.revision, merged: edited.revision, reopened: continued.revision }, start, middle, end, preservedScenery: true, preservedOtherShots: true, staleTargetRejected: true, noDuplicateRevision: true, mediaSubmissions: 0, realModel: 'Blocked', electron: 'Unrun' })
  })

  it('moves only the title opacity endpoint to one second, preserving newer audio and frozen source', async () => {
    const f = await fixture(), first = await f.call<AnimationDocument>('animation_create', { title: 'Title fade fixture', template: 'title' }, 'fade-create')
    const audioFile = join(f.directory, 'fade-fixture.wav'), wav = silentWav()
    await writeFile(audioFile, wav)
    const { content: original } = await f.library.managed.importFile(audioFile)
    const sound = { id: 'fade-audio', contentId: original.id, sha256: original.sha256, mimeType: original.mimeType, name: 'fade-fixture.wav' }
    const withAudio = await f.animation.save({ animationId: first.id, operationId: 'fade-human-add-audio', expectedRevision: first.revision,
      content: { ...first.content, assets: [sound], audio: [{ id: 'fade-track', assetId: sound.id, startFrame: 0, trimStartSeconds: 0, durationFrames: 10, volume: 0.5 }] },
    })
    const base = await f.call<AnimationDocument>('animation_get', { animationId: first.id }, 'fade-read')
    expect(base).toEqual(withAudio)
    const title = base.content.layers.find(item => item.kind === 'text')!, keys = title.keyframes.opacity!
    expect(keys.map(key => key.frame)).toEqual([0, 24])
    const frozen: AnimationRender = { id: 'historical-fade-fixture', animationId: base.id, sourceRevision: base.revision, sourceHash: sha(Buffer.from(base.content.source)),
      environment: 'fixture', format: 'png', frame: 0, snapshot: base.content, state: 'cancelled', completedFrames: 0, totalFrames: 1, createdAt: base.updatedAt, updatedAt: base.updatedAt }
    await f.repository.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'historical-fade-fixture', render: frozen } } })
    const human = await f.animation.save({ animationId: base.id, operationId: 'fade-human-adjust-audio', expectedRevision: base.revision,
      content: { ...base.content, audio: base.content.audio.map(track => ({ ...track, volume: 0.25 })) } })
    const request = { animationId: base.id, expectedRevision: base.revision, edit: { type: 'set_title_fade_in', layerId: title.id, durationSeconds: 1 } }
    const edited = await f.call<AnimationDocument>('animation_save', request, 'fade-one-second')
    const expectedKeys = [keys[0]!, { ...keys[1]!, frame: 30 }]
    expect(edited.revision).toBe(human.revision + 1)
    expect(edited.content).toEqual({ ...human.content, layers: human.content.layers.map(item => item.id !== title.id ? item : { ...item, keyframes: { ...item.keyframes, opacity: expectedKeys } }) })
    expect(await f.animation.renders(base.id)).toEqual([frozen])
    const version = { animationId: edited.id, expectedRevision: edited.revision }
    const compilation = await f.call<AnimationCompilation>('animation_compile', version, 'fade-compile')
    expect(compilation.ok).toBe(true)
    for (const frame of [0, 15, 30]) {
      expect(await f.call<AnimationPreview>('animation_preview', { ...version, frame }, `fade-preview-${frame}`)).toMatchObject({ animationId: edited.id, revision: edited.revision, frame, sourceHash: compilation.sourceHash })
    }
    expect(new Set(f.rendered.map(item => item.pngHash)).size).toBe(3)
    const audio = await f.animation.readAudio({ ...version, assetId: sound.id })
    expect(audio.bytes).toEqual(new Uint8Array(wav))
    const continued = await f.animation.save({ animationId: edited.id, expectedRevision: edited.revision, operationId: 'fade-human-keyframe', content: {
      ...edited.content, layers: edited.content.layers.map(item => item.id !== title.id ? item : { ...item, keyframes: { ...item.keyframes, opacity: [expectedKeys[0]!, { ...expectedKeys[1]!, frame: 36 }] } }),
    } })
    await expect(f.call('animation_save', { ...request, expectedRevision: edited.revision }, 'fade-stale-target')).rejects.toMatchObject({ code: 'animation_revision_conflict', outcome: 'not_executed' })
    expect(await f.call('animation_save', request, 'fade-one-second')).toEqual(edited)
    expect(await f.call('animation_get', { animationId: edited.id }, 'fade-read-human')).toEqual(continued)
    const repository = f.reopen()
    const reopened = new AnimationService({ persistence: { execute: input => repository.workbench({ type: 'animationCall', input }) },
      assets: createAnimationManagedAssets({ library: f.library, store: repository, dialog: { showOpenDialog: f.forbidden, showSaveDialog: f.forbidden }, dataDirectory: f.directory }),
      directory: join(f.directory, 'animations'),
    })
    cleanup.push(() => reopened.dispose())
    const loaded = await reopened.get(edited.id)
    expect(loaded).toEqual(continued)
    expect(loaded.content.layers.find(item => item.id === title.id)?.keyframes.opacity).toEqual([expectedKeys[0], { ...expectedKeys[1], frame: 36 }])
    const reopenedAudio = await reopened.readAudio({ animationId: loaded.id, expectedRevision: loaded.revision, assetId: sound.id })
    expect(reopenedAudio).toEqual({ ...audio, revision: loaded.revision })
    expect((await reopened.versions(edited.id)).map(item => item.revision)).toEqual([5, 4, 3, 2, 1])
    expect(f.forbidden).not.toHaveBeenCalled()
    await proof('section4-animation-title-fade', { animationId: edited.id, layerId: title.id, fps: edited.content.fps, before: keys, after: expectedKeys, revisions: { base: base.revision, merged: edited.revision, reopened: continued.revision }, previews: f.rendered, audioHash: sha(audio.bytes), audio: edited.content.audio, frozenFixtureUnchanged: true, staleTargetRejected: true, noDuplicateRevision: true, mediaSubmissions: 0, realModel: 'Blocked', electron: 'Unrun' })
  }, 30000)
})

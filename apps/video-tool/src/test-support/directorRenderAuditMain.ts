import { defaultDeskProject, deskFormat } from '../shared/workbench/agenticProject'
import {editDeskProject} from '../main/creative/tools/DirectorDeskEdits'
import { stagePath } from '../shared/workbench/directorStageEdits'
import { DEFAULT_ACTOR } from '../shared/workbench/director'
import { exportDirectorKeyframeSet } from '../main/workbench/director/DirectorKeyframeExport'
import { createDirectorRenderExecution } from '../main/workbench/director/DirectorRenderPipeline'
import { open as openZip } from 'yauzl'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, ipcMain } from 'electron'
import sharp from 'sharp'
import { createDirectorObject, createDirectorSceneContent } from '../shared/workbench/directorDefaults'
import type { DirectorCamera, DirectorScene, DirectorSceneContent } from '../shared/workbench/director'
import { directorLookAt } from '../shared/workbench/directorMath'
import { DIRECTOR_RENDER_CHANNEL } from '../shared/ipc/directorRender'
import { DirectorRenderWindow } from '../main/workbench/director/DirectorRenderWindow'
import { isDirectorRenderWebContents } from '../main/workbench/director/DirectorFrameProtocol'
import { freezeDirectorRender } from '../main/workbench/director/DirectorSnapshots'
import { DirectorRawVideoEncoder, verifyDirectorVideo } from '../main/workbench/director/DirectorEncoder'

const config = JSON.parse(await readFile(process.argv[2]!, 'utf8')) as { profile: string; output: string; token: string; graphicsBackend: 'default' | 'd3d11-warp' }
if (!isAbsolute(config.profile) || !isAbsolute(config.output) || !/^[a-f0-9-]{36}$/u.test(config.token)) throw new Error('Invalid owned director audit configuration.')
app.setPath('userData', config.profile)
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (details) => { console.info('[owned render console]', details.message) })
  contents.on('preload-error', (_event, _path, error) => { console.error('[owned preload]', error.message) })
})
// The test launcher records its chosen ANGLE backend. No sandbox, blocklist,
// driver-workaround bypass or unsafe SwiftShader flags are permitted.
const moduleDirectory = dirname(fileURLToPath(import.meta.url))
const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message) }
const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
let exiting = false
const fail = async (error: unknown) => {
  if (exiting) return
  exiting = true
  await writeFile(join(config.output, 'result.json'), JSON.stringify({ ok: false, error: error instanceof Error ? error.stack : String(error), code: (error as { code?: unknown })?.code }, null, 2), { flag: 'wx' }).catch(() => {})
  app.exit(1)
}
process.on('uncaughtException', (error) => { void fail(error) })
process.on('unhandledRejection', (error) => { void fail(error) })

void app.whenReady().then(async () => {
  await mkdir(config.output, { recursive: true })
  const initialListeners = ipcMain.listenerCount(DIRECTOR_RENDER_CHANNEL)
  let sequence = 0
  const initial = createDirectorSceneContent('真实三维运镜验证', () => `id-${++sequence}`)
  const base = stagePath(initial,initial.objects[2]!.id,'arc',2.4)
  const textureBytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#245cc6' } }).png().toBuffer()
  const sha256 = hash(textureBytes)
  const target = [0, 0.9, 0] as const
  const camera: DirectorCamera = { ...base.cameras[0]!, travelWithTarget: true, targetObjectId: base.objects[2]!.id, targetOffset: [0, 0.9, 0], interpolation: 'smooth', keyframes: [
    { frame: 0, position: [6, 3.2, 6], target, quaternion: directorLookAt([6, 3.2, 6], target), focalLengthMm: 35 },
    { frame: 40, position: [2.2, 2.2, 6.5], target, quaternion: directorLookAt([2.2, 2.2, 6.5], target), focalLengthMm: 40 },
    { frame: 80, position: [-2.2, 1.8, 6], target, quaternion: directorLookAt([-2.2, 1.8, 6], target), focalLengthMm: 35 },
    { frame: 119, position: [-5, 3.5, 5], target, quaternion: directorLookAt([-5, 3.5, 5], target), focalLengthMm: 28 },
  ] }
  const second: DirectorCamera = { ...camera, id: 'camera-B', name: '第二机位', keyframes: camera.keyframes.map((key) => ({ ...key, position: [key.position[0], key.position[1] + 2, key.position[2]], quaternion: directorLookAt([key.position[0], key.position[1] + 2, key.position[2]], key.target) })) }
  const content: DirectorSceneContent = { ...base, cameras: [camera, second], shots: [...base.shots, { id: 'shot-B', name: '第二镜头', cameraId: second.id, firstFrame: 0, lastFrame: 119 }],
    assetReferences: [{ id: 'texture', contentId: `${sha256}.png`, sha256, mimeType: 'image/png', sizeBytes: textureBytes.length, name: 'Verified texture' }],
    objects: [...base.objects, { ...createDirectorObject('person','locked-actor'), actor: { ...DEFAULT_ACTOR, body: 'slim', pose: 'wave' }, color: '#397fb0', position: [1.2,0,0], locked:true }, { ...createDirectorObject('box', 'red-box'), position: [1, 0.6, 1], color: '#df382d' }, { ...createDirectorObject('image_plane', 'picture'), position: [-1.4, 1.6, -1], textureAssetId: 'texture' }],
  }
  const scene: DirectorScene = { id: 'scene-A', revision: 1, content, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  const request = { operationId: 'real-render', sceneId: scene.id, expectedRevision: scene.revision, shotId: content.activeShotId, spec: { resolution: '720p' as const, aspect: '16:9' as const, fps: 24 as const }, kind: 'video' as const }
  const snapshot = freezeDirectorRender(scene, request)
  await writeFile(join(config.output, 'snapshot.json'), JSON.stringify(snapshot, null, 2), { flag: 'wx' })
  let textureReads = 0
  const readTexture = async (asset: { id: string }) => { assert(asset.id === 'texture', 'Unauthorized texture requested'); textureReads += 1; return { bytes: textureBytes, mimeType: 'image/png' } }
  const deskProject=editDeskProject(defaultDeskProject(),[
    {type:'desk_add',key:'road',kind:'box',scale:[8,.03,20],color:'#3A4050'},
    {type:'desk_add',key:'lamp',kind:'cylinder',position:[2,0,0],scale:[.15,3,.15]},
    {type:'desk_add',key:'light',kind:'sphere',position:[2,3.6,0],scale:[.5,.5,.5],color:'#FFEBAA'},
    {type:'desk_move',objectId:'char_default_a',motion:'walk',points:[{timeSec:0,position:[0,0,0]},{timeSec:6,position:[3,0,0]}]},
    {type:'desk_shot',objectId:'cam_object_1',move:'orbit',degrees:180,startSec:0,endSec:4,subjectId:'char_default_a'},
    {type:'desk_add',key:'near',kind:'camera',position:[0,1.2,4]},
    {type:'desk_shot',objectId:'near',move:'push',startSec:4,endSec:6,distance:.5,subjectId:'char_default_a'},
    {type:'desk_timeline',fps:24,durationSec:6,cuts:[{firstFrame:0,objectId:'cam_object_1'},{firstFrame:96,objectId:'near'}]}
  ],'desk-render')
  const deskScene={...scene,content:{...initial,desk:{format:deskFormat,project:deskProject}}} as const
  const deskRequest={...request,shotId:'timeline'}
  const deskSnapshot=freezeDirectorRender(deskScene,deskRequest)
  const deskFrames=await DirectorRenderWindow.open({jobId:'desk-film',snapshot:deskSnapshot,mainModuleDirectory:moduleDirectory,readTexture})
  const deskVideo=join(config.output,'desk.mp4'), deskSpec={width:deskSnapshot.width,height:deskSnapshot.height,fps:deskSnapshot.spec.fps,frameCount:deskSnapshot.frameCount}
  const deskEncoder=new DirectorRawVideoEncoder(deskSpec,deskVideo),deskHashes:Record<number,string>={}
  try {
    for(let i=0;i<deskSnapshot.frameCount;i++){
      const pixels=await deskFrames.requestFrame(i)
      if([0,72,95,96,143].includes(i)) {
        deskHashes[i]=hash(pixels)
        await sharp(pixels,{raw:{width:deskSpec.width,height:deskSpec.height,channels:4}}).png().toFile(join(config.output,'desk-'+i+'.png'))
      }
      await deskEncoder.writeFrame(i,pixels)
    }
    await deskEncoder.finish()
  }finally{await deskFrames.dispose();await deskEncoder.cancel()}
  const deskVerified=await verifyDirectorVideo(deskVideo,deskSpec)
  assert(new Set(Object.values(deskHashes)).size===5,'Desk animation did not advance.')
  const deskStill=await DirectorRenderWindow.open({jobId:'desk-still',snapshot:freezeDirectorRender(deskScene,{...deskRequest,kind:'image',imageFrame:96}),mainModuleDirectory:moduleDirectory,readTexture})
  try{assert(hash(await deskStill.requestFrame(0))===deskHashes[96],'Desk cut differs when reopened.')}finally{await deskStill.dispose()}
  const producer = await DirectorRenderWindow.open({ jobId: 'job-A', snapshot, mainModuleDirectory: moduleDirectory, readTexture })
  const ownedWindow = BrowserWindow.getAllWindows().find((window) => isDirectorRenderWebContents(window.webContents.id))!
  assert(ownedWindow, 'Dedicated render WebContents was not registered')
  const isolation = await ownedWindow.webContents.executeJavaScript('({applicationApi: typeof window.videoTool, legacyApi: typeof window.hoodmagic, node: typeof require, process: typeof process, renderer: typeof window.directorRender, canvasCount: document.querySelectorAll("canvas").length, devicePixelRatio: window.devicePixelRatio})') as Record<string, unknown>
  assert(isolation.applicationApi === 'undefined' && isolation.legacyApi === 'undefined' && isolation.node === 'undefined' && isolation.process === 'undefined' && isolation.renderer === 'object', 'Private render page exposed an application or Node API')
  const output = join(config.output, 'camera-original.mp4')
  const encoderSpec = { width: snapshot.width, height: snapshot.height, fps: snapshot.spec.fps, frameCount: snapshot.frameCount }
  const encoder = new DirectorRawVideoEncoder(encoderSpec, output)
  const frameHashes: Record<string, string> = {}, start = Date.now()
  try {
    for (let index = 0; index < snapshot.frameCount; index += 1) {
      const pixels = await producer.requestFrame(index)
      assert(pixels.length === snapshot.width * snapshot.height * 4, 'Frame dimensions differ from the frozen viewport')
      if (index === 0 || index === 60 || index === 119) {
        frameHashes[String(index)] = hash(pixels)
        await sharp(pixels, { raw: { width: snapshot.width, height: snapshot.height, channels: 4 } }).png().toFile(join(config.output, `frame-${index}.png`))
        const unique = new Set<number>()
        for (let offset = 0; offset < pixels.length; offset += 400) unique.add((pixels[offset]! << 16) | (pixels[offset + 1]! << 8) | pixels[offset + 2]!)
        assert(unique.size > 15, 'Rendered frame is blank or missing scene geometry')
      }
      // Artificially slow the consumer on selected frames. Rendering remains
      // request-driven; no requestAnimationFrame timing or frame drops are involved.
      if (index % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 35))
      await encoder.writeFrame(index, pixels)
    }
    await encoder.finish()
  } finally { await producer.dispose(); await encoder.cancel() }
  const verified = await verifyDirectorVideo(output, encoderSpec)
  assert(Object.values(frameHashes).length === 3 && new Set(Object.values(frameHashes)).size === 3, 'Authored camera motion did not change the actual rendered frames')
  assert(textureReads === 1, 'Texture was reloaded for every frame instead of once per frozen job')
  assert(BrowserWindow.getAllWindows().length === 0, 'Completed render window leaked')
  const stillSnapshot = freezeDirectorRender(scene, { ...request, kind: 'image', imageFrame: 60 })
  const still = await DirectorRenderWindow.open({ jobId: 'job-still', snapshot: stillSnapshot, mainModuleDirectory: moduleDirectory, readTexture })
  let stillHash: string
  try { stillHash = hash(await still.requestFrame(0)) } finally { await still.dispose() }
  assert(stillHash === frameHashes['60'], 'Cold still rendering differs from the exact same movie frame')
  const portrait = freezeDirectorRender({ ...scene, content: { ...content, panoramaId: 'texture' } }, {
    ...request, shotId: 'shot-B', spec: { resolution: '720p', aspect: '9:16', fps: 30 },
  })
  assert(portrait.cameraId === second.id, 'Changing shots did not select the second camera')
  const portraitPath = join(config.output, 'camera-portrait.mp4')
  const portraitSpec = { width: portrait.width, height: portrait.height, fps: portrait.spec.fps, frameCount: portrait.frameCount }
  const portraitFrames = await DirectorRenderWindow.open({ jobId: 'job-portrait', snapshot: portrait, mainModuleDirectory: moduleDirectory, readTexture })
  const portraitEncoder = new DirectorRawVideoEncoder(portraitSpec, portraitPath)
  const portraitHashes: string[] = []
  try {
    for (let frame = 0; frame < portrait.frameCount; frame++) {
      const pixels = await portraitFrames.requestFrame(frame)
      if (frame === 0 || frame === 75 || frame === portrait.frameCount - 1) {
        portraitHashes.push(hash(pixels))
        await sharp(pixels, { raw: { width: portrait.width, height: portrait.height, channels: 4 } }).png().toFile(join(config.output, `portrait-${frame}.png`))
      }
      await portraitEncoder.writeFrame(frame, pixels)
    }
    await portraitEncoder.finish()
  } finally { await portraitFrames.dispose(); await portraitEncoder.cancel() }
  const portraitResult = await verifyDirectorVideo(portraitPath, portraitSpec)
  assert(new Set(portraitHashes).size === 3, 'Portrait motion is missing')
  await writeFile(join(config.output, 'portrait.json'), JSON.stringify({ ...portraitResult, cameraId: portrait.cameraId, portraitHashes }, null, 2), { flag: 'wx' })
  assert(portraitResult.width === 720 && portraitResult.height === 1280 && portraitResult.frameCount === 150 &&
    portraitResult.durationSeconds === 5 && portraitResult.fps === 30, 'Portrait encoding changed the shot timing or size')
  const abort = new AbortController()
  const cancelled = await DirectorRenderWindow.open({ jobId: 'job-cancel', snapshot, mainModuleDirectory: moduleDirectory, readTexture, signal: abort.signal })
  await cancelled.requestFrame(0); abort.abort(); await cancelled.dispose()
  assert(BrowserWindow.getAllWindows().length === 0, 'Cancelled render window leaked')
  assert(ipcMain.listenerCount(DIRECTOR_RENDER_CHANNEL) === initialListeners, 'The render message listener leaked after cancellation')
  const trajectoryHashes: Record<string, string> = {}
  for (const kind of ['top', 'side', 'editor'] as const) {
    const trajectory = kind === 'editor' ? { kind, position: [8, 5, 9] as const, target: [0, 1, 0] as const } : { kind }
    const frozen = freezeDirectorRender(scene, { ...request, kind: 'image', trajectory })
    const render = await DirectorRenderWindow.open({ jobId: 'trajectory-' + kind, snapshot: frozen, mainModuleDirectory: moduleDirectory, readTexture })
    try {
      const pixels = await render.requestFrame(0); trajectoryHashes[kind] = hash(pixels)
      await sharp(pixels, { raw: { width: frozen.width, height: frozen.height, channels: 4 } }).png().toFile(join(config.output, 'trajectory-' + kind + '.png'))
    } finally { await render.dispose() }
  }
  assert(new Set(Object.values(trajectoryHashes)).size === 3, 'Trajectory views did not produce distinct clean scene images')
  const keyframeArchive = join(config.output, 'keyframes.zip')
  const keyframeResult = await exportDirectorKeyframeSet({ scene, request: { ...request, kind: 'image' }, dataDirectory: config.profile, signal: new AbortController().signal, chooseTarget: async () => keyframeArchive,
    render: createDirectorRenderExecution({ createFrames: (snapshot, signal) => DirectorRenderWindow.open({ jobId: 'batch-' + snapshot.imageFrame, snapshot, mainModuleDirectory: moduleDirectory, readTexture, signal }) }),
  })
  const archiveFiles: string[] = []
  await new Promise<void>((resolve, reject) => openZip(keyframeArchive, { lazyEntries: true }, (error, zip) => {
    if (error || !zip) { reject(error); return }
    zip.on('error', reject); zip.on('end', resolve)
    zip.on('entry', (entry) => { archiveFiles.push(entry.fileName); zip.readEntry() }); zip.readEntry()
  }))
  assert(keyframeResult.count === 4 && archiveFiles.filter((name) => name.endsWith('.png')).length === 4, 'Keyframe ZIP omitted recorded frames')
  assert(archiveFiles[0] === 'keyframe-00000-0_000s.png' && archiveFiles[3] === 'keyframe-00119-4_958s.png', 'Keyframe names or order changed')
  assert(BrowserWindow.getAllWindows().length === 0, 'Trajectory or keyframe render window leaked')
  const report = { ok: true, result: { deskVerified,deskHashes,trajectoryHashes, keyframeResult, archiveFiles, graphicsBackend: config.graphicsBackend, graphicsFeatures: app.getGPUFeatureStatus(), verified, frames: snapshot.frameCount, frameHashes, stillHash, isolation, textureReads, cameras: content.cameras.length, keySegments: camera.keyframes.length - 1, elapsedMs: Date.now() - start, maxPendingFrames: encoder.maxPendingFrames, leakedWindows: BrowserWindow.getAllWindows().length, leakedListeners: ipcMain.listenerCount(DIRECTOR_RENDER_CHANNEL) - initialListeners } }
  await writeFile(join(config.output, 'result.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  exiting = true; app.quit()
}).catch(fail)
// Dedicated job windows are routinely destroyed between framesets. Do not quit
// this test-owned process until all independent jobs and cancellation checks finish.
app.on('window-all-closed', () => {})

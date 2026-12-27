import { prepareDirectorTrajectory } from '../features/director/three/DirectorTrajectoryRender'
import type { DirectorRenderBridge } from '../../../shared/ipc/directorRender'
import { directorExportSourceFrame, evaluateDirectorExportFrame } from '../../../shared/workbench/directorMath'
import { DirectorThreeScene, createDirectorWebGLRenderer, drawDirectorComposition, readDirectorPixels } from '../features/director/three/DirectorThreeScene'
import { loadDirectorTextures } from '../features/director/three/DirectorTextures'

const bridge = (window as unknown as { directorRender?: DirectorRenderBridge }).directorRender
if (!bridge) throw new Error('The isolated director export bridge is unavailable.')
const api = bridge
let failed = false
const fail = (error: unknown) => {
  if (failed) return
  failed = true
  // This isolated page has no provider/credential input. Keep graphics exception
  // names/messages in its local console; only a bounded error code crosses IPC.
  if (error instanceof Error) console.error('[director render]', error.name, error.message.slice(0, 500))
  const code = (error as { code?: unknown })?.code
  api.fail(typeof code === 'string' ? code : 'director_render_failed')
}
window.addEventListener('error', (event) => fail(event.error))
window.addEventListener('unhandledrejection', (event) => fail(event.reason))

void (async () => {
  const snapshot = await api.initialize()
  const canvas = document.getElementById('director-output') as HTMLCanvasElement
  if (snapshot.scene.desk) {
    const { prepareDeskRender } = await import('./DeskRender')
    return prepareDeskRender(canvas, snapshot, api, fail)
  }
  const renderer = createDirectorWebGLRenderer(canvas), graph = new DirectorThreeScene()
  renderer.setPixelRatio(1); renderer.setSize(snapshot.width, snapshot.height, false)
  canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); fail(Object.assign(new Error('Context lost'), { code: 'director_render_context_lost' })) })
  const textures = await loadDirectorTextures(snapshot.scene.assetReferences, (asset) => api.readTexture(asset.id))
  graph.update(snapshot.scene, textures.textures)
  const camera = snapshot.scene.cameras.find((item) => item.id === snapshot.cameraId)!
  const initial = evaluateDirectorExportFrame(snapshot, 0)
  graph.sampleObjects(snapshot.scene, directorExportSourceFrame(snapshot, 0))
  graph.setCamera(initial, camera.sensorWidthMm, initial.aspectRatio ?? snapshot.width / snapshot.height)
  await renderer.compileAsync(graph.scene, graph.camera)
  let nextIndex = 0, rendering = false
  const unsubscribe = api.onFrame(({ index }) => {
    if (failed) return
    if (rendering || index !== nextIndex) { fail(Object.assign(new Error('Unordered frame request'), { code: 'director_frame_identity_invalid' })); return }
    rendering = true
    try {
      const pose = evaluateDirectorExportFrame(snapshot, index), aspect = pose.aspectRatio ?? snapshot.width / snapshot.height
      graph.sampleObjects(snapshot.scene, directorExportSourceFrame(snapshot, index))
      graph.setCamera(pose, camera.sensorWidthMm, aspect)
      const disposeTrajectory = snapshot.trajectory ? prepareDirectorTrajectory(graph, snapshot) : undefined
      drawDirectorComposition(renderer, graph, { x: 0, y: 0, width: snapshot.width, height: snapshot.height }, snapshot.trajectory ? snapshot.width / snapshot.height : aspect)
      const pixels = readDirectorPixels(renderer, snapshot.width, snapshot.height)
      disposeTrajectory?.()
      nextIndex += 1
      api.submitFrame({ index, width: snapshot.width, height: snapshot.height, pixels })
    } catch (error) { fail(error) } finally { rendering = false }
  })
  window.addEventListener('unload', () => { unsubscribe(); textures.dispose(); graph.dispose(); renderer.dispose() }, { once: true })
  api.ready()
})().catch(fail)

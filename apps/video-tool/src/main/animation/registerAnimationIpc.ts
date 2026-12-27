import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { ANIMATION_CHANNEL, type AnimationApi, type AnimationAction } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'

const emptyActions = new Set<AnimationAction>(['pickSceneDirectory','list', 'environment', 'environmentLogs','motionTools','installBlender','cancelBlenderInstall'])
const identityActions = new Set<AnimationAction>(['get', 'versions', 'renders', 'cancel', 'exportFile', 'deletionImpact'])
const objectKeys: Partial<Record<AnimationAction, readonly string[]>> = {
  listCatalog: ['search', 'trash', 'projectId', 'sort', 'limit', 'cursor'],
  create: ['operationId', 'title', 'template', 'width', 'height', 'fps', 'frameCount'],
  save: ['operationId', 'animationId', 'expectedRevision', 'content', 'editorId'],
  rename: ['operationId', 'animationId', 'expectedRevision', 'title'],
  duplicate: ['operationId', 'animationId', 'expectedRevision', 'title'],
  trash: ['operationId', 'animationId', 'expectedRevision'], restoreTrashed: ['operationId', 'animationId', 'expectedRevision'],
  purge: ['operationId', 'animationId', 'expectedRevision', 'impactFingerprint', 'confirmation'],
  editorLease: ['animationId', 'editorId', 'action'], setProjects: ['operationId', 'animationId', 'expectedRevision', 'projectIds'],
  restore: ['operationId', 'animationId', 'expectedRevision', 'sourceRevision', 'editorId'],
  compile: ['animationId', 'expectedRevision'], preview: ['animationId', 'expectedRevision', 'sourceRevision', 'frame'],
  readAudio: ['animationId', 'expectedRevision', 'assetId'], render: ['operationId', 'animationId', 'expectedRevision', 'format', 'frame', 'editorId'],
  importAsset: ['operationId', 'animationId', 'expectedRevision', 'editorId', 'selection'], manageEnvironment: ['operationId', 'action'],
}

/** Reuse the composition root's sender assertion; generated render windows have
 * no preload and must never be admitted as an ordinary application window. */
export function registerAnimationIpc(ipc: Pick<IpcMain, 'handle' | 'removeHandler'>, api: AnimationApi, assertSender: (event: IpcMainInvokeEvent) => void): () => void {
  const actions = new Set<AnimationAction>(['pickSceneDirectory','list', 'listCatalog', 'get', 'create', 'save', 'rename', 'duplicate', 'trash', 'restoreTrashed', 'deletionImpact', 'purge', 'editorLease', 'setProjects', 'versions', 'restore', 'compile', 'preview', 'readAudio', 'render', 'renders', 'cancel', 'importAsset', 'exportFile', 'environment', 'manageEnvironment', 'environmentLogs','motionTools','installBlender','cancelBlenderInstall'])
  ipc.handle(ANIMATION_CHANNEL, async (event, action: AnimationAction, args: unknown[]) => {
    assertSender(event)
    if (!actions.has(action) || !Array.isArray(args) || args.length > 1) throw new AnimationError('animation_action_invalid', 'The animation action is unavailable.')
    const keys = objectKeys[action], input = args[0]
    if (emptyActions.has(action) ? args.length !== 0 : identityActions.has(action) ? args.length !== 1 || typeof input !== 'string' : !keys || args.length !== 1 || !input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) throw new AnimationError('animation_action_input_invalid', 'The animation action input is invalid.')
    if (action === 'pickSceneDirectory') return (await import('./remotion/ImportScene')).pickSceneDirectory()
    const method = api[action] as (...values: unknown[]) => Promise<unknown>
    return method.apply(api, args)
  })
  return () => ipc.removeHandler(ANIMATION_CHANNEL)
}

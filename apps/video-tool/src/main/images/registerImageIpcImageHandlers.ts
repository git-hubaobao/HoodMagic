import { createHash } from 'node:crypto'
import type { StagedImageReferencePublicDto } from '@hoodmagic/image-core'
import type { ListImageArtifactsRequest } from '../../shared/video'
import { IMAGE_IPC_CHANNELS } from '../../shared/video'
import { toControlledImageArtifactUrl } from './registerImageArtifactProtocol'
import type { ImageIpcDependencies, ImageIpcHandler, ImageIpcRegistrar } from './registerImageIpcContracts'
import { projectStagedReference, projectTask, publicArtifacts } from './registerImageIpcProjection'
import { safeHandler } from './registerImageIpcSafety'
import {
  assertArgumentCount,
  fail,
  parseIdentifier,
  parseObjectRequest,
  parseStageRequest,
} from './registerImageIpcValidation'

export const registerImageDomainIpcHandlers = (
  registrar: ImageIpcRegistrar,
  dependencies: ImageIpcDependencies,
): void => {
  const handle = (channel: string, handler: ImageIpcHandler): void => registrar.handle(channel, safeHandler(handler))
  const nativeOriginal = async (artifactId: string) => {
    const original = await dependencies.resolveNativeArtifact?.(artifactId)
    if (!original || original.id !== artifactId || !['image/png', 'image/jpeg', 'image/webp'].includes(original.mimeType) ||
      original.bytes.byteLength !== original.sizeBytes || createHash('sha256').update(original.bytes).digest('hex') !== original.contentHash)
      throw new Error('Image operation failed.')
    return original
  }

  handle(IMAGE_IPC_CHANNELS.pickAndStageReferences, async (_event, ...args) => {
    assertArgumentCount(args, 0)
    const result = await dependencies.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    })
    if (result.canceled) return []
    if (result.filePaths.length > 16) fail('picker returned more than 16 images.')
    if (result.filePaths.length === 0) return []
    return (await dependencies.stagingService.stagePaths([...result.filePaths])).map(projectStagedReference)
  })

  handle(IMAGE_IPC_CHANNELS.stageReferences, async (_event, ...args) => {
    const request = parseStageRequest(args)
    const stagedReferences: StagedImageReferencePublicDto[] = []
    try {
      for (const entry of request.entries) {
        stagedReferences.push(
          await dependencies.stagingService.stageBytes({
            name: entry.name,
            mimeType: entry.declaredMimeType,
            bytes: new Uint8Array(entry.bytes),
          }),
        )
      }
    } catch (error) {
      const referenceIds = [...new Set(stagedReferences.map((reference) => reference.referenceId))]
      if (referenceIds.length > 0) {
        try {
          await dependencies.stagingService.release(referenceIds)
        } catch {
          // Preserve the staging failure; rollback is best-effort at this boundary.
        }
      }
      throw error
    }
    return stagedReferences.map(projectStagedReference)
  })

  handle(IMAGE_IPC_CHANNELS.stageArtifactReference, async (_event, ...args) => {
    const request = parseObjectRequest(args, ['artifactId'])
    const artifactId = parseIdentifier(request.artifactId, 'artifactId')
    const artifact = (await dependencies.readArtifacts()).find((candidate) => candidate.id === artifactId)
    if (!artifact) {
      const original = await nativeOriginal(artifactId)
      return projectStagedReference(await dependencies.stagingService.stageBytes({ name: `${artifactId}.${original.mimeType === 'image/jpeg' ? 'jpg' : original.mimeType.split('/')[1]}`, mimeType: original.mimeType, bytes: original.bytes }))
    }
    return projectStagedReference(await dependencies.stagingService.stageArtifact(artifact))
  })

  handle(IMAGE_IPC_CHANNELS.releaseReferences, async (_event, ...args) => {
    const request = parseObjectRequest(args, ['referenceIds'])
    const values = request.referenceIds
    if (!Array.isArray(values)) return fail('referenceIds must be an array.')
    if (values.length < 1 || values.length > 16) return fail('referenceIds must contain between 1 and 16 IDs.')
    const referenceIds = values.map((value: unknown) => parseIdentifier(value, 'referenceId'))
    if (new Set(referenceIds).size !== referenceIds.length) fail('referenceIds must not contain duplicates.')
    await dependencies.stagingService.release(referenceIds)
  })

  handle(IMAGE_IPC_CHANNELS.cancelTask, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const result = await dependencies.taskCoordinator.cancel(parseIdentifier(args[0], 'taskId'))
    return result ? projectTask(result) : undefined
  })

  handle(IMAGE_IPC_CHANNELS.deleteTask, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const taskId = parseIdentifier(args[0], 'taskId')
    const task = (await dependencies.taskCoordinator.list()).find(item => item.id === taskId)
    if (task?.request.origin.kind === 'chat') fail('Chat messages can only be removed with their conversation.')
    await dependencies.taskCoordinator.delete(taskId)
  })

  handle(IMAGE_IPC_CHANNELS.listTasks, async (_event, ...args) => {
    assertArgumentCount(args, 0)
    return (await dependencies.taskCoordinator.list()).map(projectTask)
  })

  handle(IMAGE_IPC_CHANNELS.listArtifacts, async (_event, ...args) => {
    const request = parseObjectRequest(args, ['taskId'], []) as ListImageArtifactsRequest
    const taskId = Object.hasOwn(request, 'taskId') ? parseIdentifier(request.taskId, 'taskId') : undefined
    const artifacts = await dependencies.readArtifacts()
    return publicArtifacts(
      taskId === undefined ? artifacts : artifacts.filter((artifact) => artifact.taskId === taskId),
    )
  })

  handle(IMAGE_IPC_CHANNELS.downloadArtifact, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const artifactId = parseIdentifier(args[0], 'artifactId')
    const legacy = (await dependencies.readArtifacts()).find((candidate) => candidate.id === artifactId)
    const native = legacy ? undefined : await nativeOriginal(artifactId)
    const artifact = legacy ?? native!
    const extension = artifact.mimeType === 'image/png' ? 'png' : artifact.mimeType === 'image/jpeg' ? 'jpg' : 'webp'
    const label =
      artifact.mimeType === 'image/png' ? 'PNG image' : artifact.mimeType === 'image/jpeg' ? 'JPEG image' : 'WebP image'
    const destination = await dependencies.showSaveDialog({
      defaultPath: `${artifact.id}.${extension}`,
      filters: [{ name: label, extensions: [extension] }],
    })
    if (destination.canceled || !destination.filePath) return { cancelled: true }

    const bytes = native ? native.bytes : await (async () => {
      const response = await dependencies.fetchControlledArtifact(toControlledImageArtifactUrl(artifact.id))
      if (!response.ok || response.headers.get('content-type') !== artifact.mimeType) throw new Error('Image operation failed.')
      return new Uint8Array(await response.arrayBuffer())
    })()
    if (bytes.byteLength !== artifact.sizeBytes) throw new Error('Image operation failed.')
    await dependencies.writeDownloadFile(destination.filePath, bytes)
    return { cancelled: false }
  })

  handle(IMAGE_IPC_CHANNELS.revealArtifact, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const artifactId = parseIdentifier(args[0], 'artifactId')
    const artifact = (await dependencies.readArtifacts()).find((candidate) => candidate.id === artifactId) ?? await nativeOriginal(artifactId)
    dependencies.showItemInFolder(artifact.filePath)
  })
}

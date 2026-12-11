import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { ProjectCleanupCoordinator } from './projectCleanup'
import { VideoToolDataStore } from './videoToolDataStore'
import { WorkflowRepository } from './workflows/workflowRepository'

const temporaryDirectories: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const createRun = (workflowId: string, id: string): WorkflowNodeRun => ({
  id,
  commandId: `command-${id}`,
  workflowId,
  nodeId: 'video-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'Persisted prompt',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'provider-v1',
    model: 'doubao-seedance-2-0-260128',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: `fingerprint-${id}`,
  request: {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'Persisted prompt',
    mode: 'text_only',
    content: [{ type: 'text', text: 'Persisted prompt' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  createdAt: '2026-07-12T10:00:00.000Z',
  updatedAt: '2026-07-12T10:00:00.000Z',
  completedAt: '2026-07-12T10:00:00.000Z',
})

const seedCanvas = async (
  dataStore: VideoToolDataStore,
  itemId: string,
  workflowOwnerId: string,
  folderId = 'folder-1',
) =>
  dataStore.transact((data) => ({
    ...data,
    folders: [
      {
        id: folderId,
        name: 'Folder',
        createdAt: '2026-07-12T09:00:00.000Z',
        updatedAt: '2026-07-12T09:00:00.000Z',
        sortOrder: 0,
      },
    ],
    workspaceItems: [
      {
        id: itemId,
        kind: 'canvas' as const,
        title: 'Canvas',
        folderId,
        workflowOwnerId,
        createdAt: '2026-07-12T09:00:00.000Z',
        updatedAt: '2026-07-12T09:00:00.000Z',
        sortOrder: 0,
      },
      {
        id: 'chat-keep',
        kind: 'chat' as const,
        title: 'Keep chat',
        folderId,
        createdAt: '2026-07-12T09:01:00.000Z',
        updatedAt: '2026-07-12T09:01:00.000Z',
        sortOrder: 1,
        taskIds: [],
      },
    ],
    activeWorkspaceItem: { id: itemId, kind: 'canvas' as const },
  }))

const waitForWorkflowLifecycleToClose = async (repository: WorkflowRepository, workflowId: string): Promise<void> => {
  const timeoutMs = 5_000
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await repository.withWorkflowSubmission(workflowId, async () => undefined)
    } catch (error) {
      expect(error).toMatchObject({ name: 'WorkflowLifecycleClosedError' })
      return
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`Workflow lifecycle did not close within ${timeoutMs}ms for Canvas deletion.`)
}

describe('ProjectCleanupCoordinator', () => {
  test('deleting a folder only ungroups its items and never deletes their workflows', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-folder-delete-'))
    temporaryDirectories.push(dataDirectory)
    const dataStore = new VideoToolDataStore(join(dataDirectory, 'data.json'))
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('canvas-owner')
    await seedCanvas(dataStore, 'canvas-1', 'canvas-owner')
    const deleteWorkflow = vi.spyOn(repository, 'deletePrimaryWorkflow')
    const coordinator = new ProjectCleanupCoordinator({ dataStore, repository })

    await coordinator.deleteProject('folder-1')

    expect(deleteWorkflow).not.toHaveBeenCalled()
    await expect(dataStore.read()).resolves.toMatchObject({
      folders: [],
      workspaceItems: [{ id: 'canvas-1', workflowOwnerId: 'canvas-owner' }, { id: 'chat-keep' }],
      pendingProjectCleanups: [],
    })
    await expect(repository.getWorkflow(workflow.id)).resolves.toEqual(workflow)
  })

  test('deleting a canvas cleans its owner workflow and runs but preserves downloaded media', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-canvas-delete-'))
    temporaryDirectories.push(dataDirectory)
    const dataStore = new VideoToolDataStore(join(dataDirectory, 'data.json'))
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('legacy-project')
    await repository.saveRun(createRun(workflow.id, 'run-delete'))
    await seedCanvas(dataStore, 'canvas-legacy', 'legacy-project')
    const downloadPath = join(dataDirectory, 'downloads', 'paid-result.mp4')
    await mkdir(join(dataDirectory, 'downloads'), { recursive: true })
    await writeFile(downloadPath, 'paid download stays', 'utf8')
    const coordinator = new ProjectCleanupCoordinator({ dataStore, repository })

    await coordinator.deleteWorkspaceItem('canvas-legacy')

    await expect(dataStore.read()).resolves.toMatchObject({
      folders: [{ id: 'folder-1' }],
      workspaceItems: [{ id: 'chat-keep' }],
      pendingProjectCleanups: [],
    })
    await expect(repository.listRuns(workflow.id)).resolves.toEqual([])
    await expect(
      readFile(join(repository.workflowsDirectory, `${encodeURIComponent(workflow.id)}.json`), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(downloadPath, 'utf8')).resolves.toBe('paid download stays')
    await expect(repository.withWorkflowSubmission(workflow.id, async () => 'must-not-run')).rejects.toMatchObject({
      name: 'WorkflowLifecycleClosedError',
    })
  })

  test('persists failed canvas cleanup intent and recovers it without deleting downloads', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-canvas-cleanup-recovery-'))
    temporaryDirectories.push(dataDirectory)
    const dataPath = join(dataDirectory, 'data.json')
    const dataStore = new VideoToolDataStore(dataPath)
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('canvas-owner-recovery')
    const run = createRun(workflow.id, 'run-recovery')
    await repository.saveRun(run)
    await seedCanvas(dataStore, 'canvas-recovery', 'canvas-owner-recovery')
    const downloadPath = join(dataDirectory, 'downloads', 'paid-result.mp4')
    await mkdir(join(dataDirectory, 'downloads'), { recursive: true })
    await writeFile(downloadPath, 'paid download stays', 'utf8')
    const cleanupFailure = new Error('workflow cleanup unavailable')
    vi.spyOn(repository, 'deletePrimaryWorkflow').mockRejectedValueOnce(cleanupFailure)
    const onCleanupError = vi.fn()
    const coordinator = new ProjectCleanupCoordinator({
      dataStore,
      repository,
      now: () => '2026-07-12T10:30:00.000Z',
      onCleanupError,
    })

    await coordinator.deleteWorkspaceItem('canvas-recovery')

    expect(onCleanupError).toHaveBeenCalledWith('canvas-owner-recovery', cleanupFailure)
    await expect(dataStore.read()).resolves.toMatchObject({
      pendingProjectCleanups: [{ projectId: 'canvas-owner-recovery', requestedAt: '2026-07-12T10:30:00.000Z' }],
    })
    await expect(repository.listRuns(workflow.id)).resolves.toEqual([run])

    const restartedStore = new VideoToolDataStore(dataPath)
    const restartedRepository = new WorkflowRepository({ dataDirectory })
    await new ProjectCleanupCoordinator({
      dataStore: restartedStore,
      repository: restartedRepository,
    }).recoverPendingCleanups()

    await expect(restartedStore.read()).resolves.toMatchObject({ pendingProjectCleanups: [] })
    await expect(restartedRepository.listRuns(workflow.id)).resolves.toEqual([])
    await expect(readFile(downloadPath, 'utf8')).resolves.toBe('paid download stays')
  })

  test('reopens the lifecycle when both the Canvas deletion transaction and recovery read fail', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-canvas-delete-double-failure-'))
    temporaryDirectories.push(dataDirectory)
    const dataStore = new VideoToolDataStore(join(dataDirectory, 'data.json'))
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('canvas-owner-double-failure')
    await seedCanvas(dataStore, 'canvas-double-failure', 'canvas-owner-double-failure')
    const transactionFailure = new Error('deletion transaction unavailable')
    const recoveryReadFailure = new Error('recovery read unavailable')
    vi.spyOn(dataStore, 'transact').mockRejectedValueOnce(transactionFailure)
    vi.spyOn(dataStore, 'readStrict').mockRejectedValueOnce(recoveryReadFailure)
    const coordinator = new ProjectCleanupCoordinator({ dataStore, repository })

    await expect(coordinator.deleteWorkspaceItem('canvas-double-failure')).rejects.toBe(transactionFailure)

    await expect(repository.withWorkflowSubmission(workflow.id, async () => 'admitted-after-failure')).resolves.toBe(
      'admitted-after-failure',
    )
  })

  test('reopens the lifecycle when real data corruption makes strict Canvas deletion fail after a fallback read', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-canvas-delete-corrupt-data-'))
    temporaryDirectories.push(dataDirectory)
    const dataPath = join(dataDirectory, 'data.json')
    const dataStore = new VideoToolDataStore(dataPath)
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('canvas-owner-corrupt-data')
    await seedCanvas(dataStore, 'canvas-corrupt-data', 'canvas-owner-corrupt-data')
    const coordinator = new ProjectCleanupCoordinator({ dataStore, repository })
    let releaseSubmission!: () => void
    const submissionReleased = new Promise<void>((resolve) => {
      releaseSubmission = resolve
    })
    let markSubmissionActive!: () => void
    const submissionActive = new Promise<void>((resolve) => {
      markSubmissionActive = resolve
    })
    const heldSubmission = repository.withWorkflowSubmission(workflow.id, async () => {
      markSubmissionActive()
      await submissionReleased
      return 'held-submission-finished'
    })
    await submissionActive

    const deletion = coordinator.deleteWorkspaceItem('canvas-corrupt-data')
    await waitForWorkflowLifecycleToClose(repository, workflow.id)
    const damagedBytes = Buffer.from('{ "version": 2, "workspaceItems": [\r\n', 'utf8')
    await writeFile(dataPath, damagedBytes)
    releaseSubmission()

    await expect(heldSubmission).resolves.toBe('held-submission-finished')
    await expect(deletion).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_json',
    })
    await expect(dataStore.read()).resolves.toMatchObject({
      version: 4,
      workspaceItems: [],
    })
    await expect(readFile(dataPath)).resolves.toEqual(damagedBytes)
    await expect(repository.withWorkflowSubmission(workflow.id, async () => 'admitted-after-corruption')).resolves.toBe(
      'admitted-after-corruption',
    )
  }, 10_000)
})

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { WORKFLOW_RUNTIME_IPC_CHANNELS } from '../../shared/ipc/workflowRuntime'
import { JsonGenerationRuntimeReadModel } from '../features/generation/JsonGenerationRuntimeReadModel'
import type { WorkflowRuntimeIpcHandler, WorkflowRuntimeIpcSender } from './registerWorkflowRuntimeIpc'
import {
  createWorkflowRuntimeMainComposition,
  type WorkflowRuntimeElectronIpcMain,
} from './WorkflowRuntimeMainComposition'
import { WorkflowRepository } from './workflowRepository'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('createWorkflowRuntimeMainComposition', () => {
  it('registers the real persistent source on ipcMain and disposes every handler', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-workflow-runtime-main-'))
    directories.push(directory)
    const repository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true })
    const workflow = await repository.getPrimaryWorkflow('runtime-main-project')
    const handlers = new Map<string, WorkflowRuntimeIpcHandler>()
    const ipcMain: WorkflowRuntimeElectronIpcMain = {
      handle: (channel, listener) => {
        handlers.set(channel, listener as WorkflowRuntimeIpcHandler)
      },
      removeHandler: (channel) => {
        handlers.delete(channel)
      },
    }
    const frame = {
      url: 'http://127.0.0.1:5173/workflow',
      parent: null,
      isDestroyed: () => false,
      send: () => undefined,
    }
    const sender: WorkflowRuntimeIpcSender = {
      id: 71,
      mainFrame: frame,
      isDestroyed: () => false,
      send: () => undefined,
      once: () => undefined,
      removeListener: () => undefined,
    }
    const registration = createWorkflowRuntimeMainComposition({
      ipcMain,
      workflowRepository: repository,
      generationReadModel: new JsonGenerationRuntimeReadModel(directory),
      developmentRendererUrl: 'http://127.0.0.1:5173/',
      packagedRendererPath: resolve(directory, 'renderer/index.html'),
      isApplicationWebContents: (candidate) => candidate.id === sender.id,
    })

    expect([...handlers.keys()]).toEqual([
      WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot,
      WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents,
      WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents,
      WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents,
    ])
    await expect(
      handlers.get(WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot)?.(
        { sender, senderFrame: frame },
        { workflowId: workflow.id },
      ),
    ).resolves.toMatchObject({
      workflowId: workflow.id,
      documentProjection: { id: workflow.id },
      lastSequence: 0,
    })

    registration.dispose()
    expect(handlers.size).toBe(0)
  })
})

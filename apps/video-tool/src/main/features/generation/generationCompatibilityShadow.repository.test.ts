import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'

import { WorkflowRepository } from '../../workflows/workflowRepository'

const temporaryDirectories: string[] = []

const createTemporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-compatibility-'))
  temporaryDirectories.push(directory)
  return directory
}

const legacyRun = (workflowId: string): WorkflowVideoNodeRun => ({
  mediaKind: 'video',
  id: 'legacy-run-1',
  commandId: 'legacy-command-1',
  workflowId,
  nodeId: 'video-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'A production compatibility read',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'profile-fingerprint',
    model: 'video-model',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: 'legacy-fingerprint-1',
  request: {
    provider: 'hoodmagic',
    model: 'video-model',
    prompt: 'A production compatibility read',
    mode: 'text_only',
    content: [{ type: 'text', text: 'A production compatibility read' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  output: {
    availability: 'available',
    videoUrl: 'https://cdn.example.test/legacy-run-1.mp4',
    createdAt: '2026-07-28T00:00:01.000Z',
  },
  createdAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:01.000Z',
  completedAt: '2026-07-28T00:00:01.000Z',
})

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('WorkflowRepository generation compatibility read', () => {
  it('projects persisted legacy runs through generation-core on the real list path', async () => {
    const repository = new WorkflowRepository({
      dataDirectory: await createTemporaryDirectory(),
      generationRuntimeV2: true,
    })
    const workflow = await repository.getPrimaryWorkflow('compatibility-project')
    await repository.saveRun(legacyRun(workflow.id))

    await expect(repository.listRuns(workflow.id)).resolves.toHaveLength(1)
    expect(repository.getGenerationCompatibilityShadow(workflow.id)).toMatchObject({
      readOnly: true,
      runtimeV2Enabled: true,
      legacyRunCount: 1,
      view: {
        writeMode: 'v2',
        runs: [expect.objectContaining({ id: 'legacy-run-1', status: 'succeeded' })],
        artifacts: [expect.objectContaining({ runId: 'legacy-run-1', mediaKind: 'video' })],
        diagnostics: [],
      },
    })
  })
})

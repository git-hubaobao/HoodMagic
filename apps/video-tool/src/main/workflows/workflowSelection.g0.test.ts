import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'

import { WorkflowRepository } from './workflowRepository'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('workflow output selection safety', () => {
  it.each(['queued', 'running', 'failed', 'cancelled'] as const)(
    'rejects selecting a %s video run that has no usable output',
    async (status) => {
      const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-g0-selection-'))
      temporaryDirectories.push(dataDirectory)
      const repository = new WorkflowRepository({ dataDirectory })
      const workflow = await repository.getPrimaryWorkflow('g0-video-selection')
      const run: WorkflowVideoNodeRun = {
        mediaKind: 'video',
        id: 'video-run-queued',
        commandId: 'video-command-queued',
        workflowId: workflow.id,
        nodeId: 'video-1',
        status,
        inputSnapshot: {
          promptNodeId: 'prompt-1',
          prompt: 'Create a video',
          references: [],
          provider: 'hoodmagic',
          providerProfileFingerprint: 'video-profile-1',
          model: 'doubao-seedance-2-0-260128',
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
          enableWebSearch: false,
          watermark: false,
          returnLastFrame: false,
        },
        inputFingerprint: 'video-input-queued',
        request: {
          provider: 'hoodmagic',
          model: 'doubao-seedance-2-0-260128',
          prompt: 'Create a video',
          mode: 'text_only',
          content: [{ type: 'text', text: 'Create a video' }],
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
        },
        createdAt: '2026-07-27T00:00:00.000Z',
        updatedAt: '2026-07-27T00:00:00.000Z',
      }
      await repository.saveRun(run)

      await expect(
        repository.selectRun({
          workflowId: workflow.id,
          nodeId: 'video-1',
          runId: run.id,
          expectedRevision: workflow.revision,
        }),
      ).rejects.toThrow()
    },
  )
})

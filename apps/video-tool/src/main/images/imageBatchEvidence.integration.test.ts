import { mkdir, mkdtemp, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createImageTask, type ImageParameterEvidence, markImageTaskRunning } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { VideoToolDataStore } from '../videoToolDataStore'
import { ImageArtifactStore } from './imageArtifactStore'
import { ImageTaskPersistence } from './imageTaskPersistence'

describe('durable non-square batch evidence', () => {
  it.each(['mismatch', 'partial', 'missing', 'excess', 'malformed'] as const)(
    'keeps precise counts, indexes and bytes for %s responses',
    async (scenario) => {
      const root = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'image-batch-evidence-'))
      const dataPath = join(directory, 'data.json')
      const dataStore = new VideoToolDataStore(dataPath)
      const running = markImageTaskRunning(
        createImageTask(
          {
            providerProfileId: 'profile',
            modelConfigId: 'image2',
            upstreamModel: 'gpt-image-2',
            configurationFingerprint: 'frozen',
            prompt: 'fixture',
            size: '1536x2048',
            parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
            quality: 'auto',
            outputFormat: 'png',
            count: 2,
            origin: { kind: 'chat', workspaceItemId: 'chat' },
          },
          { taskId: 'batch' },
        ),
      )
      const good = await sharp({ create: { width: 1536, height: 2048, channels: 3, background: '#123456' } })
        .png()
        .toBuffer()
      const bad = await sharp({ create: { width: 1312, height: 1199, channels: 3, background: '#123456' } })
        .png()
        .toBuffer()
      const bytes =
        scenario === 'malformed'
          ? [good, bad]
          : scenario === 'mismatch'
            ? [good, bad]
            : scenario === 'partial'
              ? [good, Buffer.from('broken image')]
              : scenario === 'missing'
                ? [good]
                : [good, good, bad]
      const evidence: ImageParameterEvidence = {
        version: 1,
        stage: 'response',
        intent: { size: '1536x2048', n: 2 },
        frozen: { size: '1536x2048', n: 2 },
        sent: { size: '1536x2048', outputFormat: 'png', n: 2 },
        response: { httpStatus: 200, returnedCount: scenario === 'malformed' ? 3 : bytes.length },
        outputs: [],
      }
      running.parameterEvidence = evidence
      await dataStore.transact((data) => ({ ...data, imageTasks: [running] }))
      const artifactDirectory = join(directory, 'artifacts')
      const persistence = new ImageTaskPersistence({
        dataStore,
        artifactStore: new ImageArtifactStore({ directory: artifactDirectory }),
      })
      const completed = await persistence.persistOutputs(
        running,
        bytes.map((b, index) => ({
          b64Json: b.toString('base64'),
          ...(scenario === 'malformed' ? { outputIndex: index + 1 } : {}),
        })),
      )
      expect(completed?.status).toBe('succeeded')
      expect(completed?.result).toMatchObject({
        outputCount: scenario === 'excess' || scenario === 'mismatch' ? 2 : 1,
        failedOutputCount: scenario === 'excess' || scenario === 'mismatch' ? 0 : 1,
      })
      expect(completed?.parameterEvidence?.outputs.map(({ outputIndex, status }) => ({ outputIndex, status }))).toEqual(
        scenario === 'malformed'
          ? [
              { outputIndex: 0, status: 'missing' },
              { outputIndex: 1, status: 'accepted' },
              { outputIndex: 2, status: 'excess' },
            ]
          : scenario === 'excess'
            ? [
                { outputIndex: 0, status: 'accepted' },
                { outputIndex: 1, status: 'accepted' },
                { outputIndex: 2, status: 'excess' },
              ]
            : [
                { outputIndex: 0, status: 'accepted' },
                {
                  outputIndex: 1,
                  status: scenario === 'mismatch' ? 'accepted' : scenario === 'partial' ? 'rejected' : 'missing',
                },
              ],
      )
      if (scenario === 'mismatch')
        expect(completed?.parameterEvidence?.outputs[1]).toMatchObject({ width: 1312, height: 1199 })
      const disk = await new VideoToolDataStore(dataPath).read()
      expect(disk.imageTasks[0]?.request.parameterSelection).toEqual({ aspectRatio: '3:4', resolutionTier: '2k' })
      expect(disk.imageTasks[0]?.parameterEvidence).toEqual(completed?.parameterEvidence)
      expect(disk.imageTasks[0]?.result?.warnings).toEqual(completed?.result?.warnings)
      if (scenario === 'malformed') expect(disk.imageArtifacts[0]?.outputIndex).toBe(1)
      expect(disk.imageArtifacts).toHaveLength(scenario === 'excess' || scenario === 'mismatch' ? 2 : 1)
      expect(await readdir(artifactDirectory)).toHaveLength(scenario === 'excess' || scenario === 'mismatch' ? 2 : 1)
    },
  )
})

import { createImageTask, markImageTaskRunning, markImageTaskSucceeded } from '@hoodmagic/image-core'
import { expect, it } from 'vitest'
import { sanitizeImageTask } from './imageTaskArtifactData'

it('preserves edit overrides, original intent and successful warnings through storage normalization', () => {
  const task = markImageTaskSucceeded(
    markImageTaskRunning(
      createImageTask(
        {
          providerProfileId: 'provider-stable',
          modelConfigId: 'model-stable',
          upstreamModel: 'gpt-image-2',
          configurationFingerprint: 'snapshot',
          prompt: 'fixture',
          size: '1536x2048',
          quality: 'high',
          outputFormat: 'png',
          count: 1,
          origin: { kind: 'chat', workspaceItemId: 'chat' },
          editMode: 'masked_edit',
          editSizeOverride: '2160x2160',
          parameterSelection: { aspectRatio: '1:1', resolutionTier: '4k' },
          referenceImages: [
            {
              source: 'staged_file',
              referenceId: 'ref',
              name: 'ref.png',
              mimeType: 'image/png',
              size: 123,
              width: 10,
              height: 10,
              filePath: 'C:/fixture/ref.png',
            },
          ],
        },
        { taskId: 'image' },
      ),
    ),
    {
      artifactIds: ['artifact'],
      outputCount: 1,
      failedOutputCount: 0,
      outputContractVersion: 1,
      warnings: [
        {
          code: 'image_output_size_mismatch',
          message: 'size differs',
          outputIndex: 0,
          outputSize: { expectedWidth: 2160, expectedHeight: 2160, actualWidth: 1370, actualHeight: 1148 },
        },
        {
          code: 'image_output_format_mismatch',
          message: 'format differs',
          outputIndex: 0,
          outputFormat: { expected: 'png', actual: 'jpeg' },
        },
      ],
    },
  )
  const restored = sanitizeImageTask(JSON.parse(JSON.stringify(task)))
  expect(restored?.request).toMatchObject({
    providerProfileId: 'provider-stable',
    modelConfigId: 'model-stable',
    size: '1536x2048',
    editSizeOverride: '2160x2160',
    parameterSelection: { aspectRatio: '1:1', resolutionTier: '4k' },
  })
  expect(restored?.result).toEqual(task.result)
  expect(sanitizeImageTask(restored)).toEqual(restored)
  const oldFailure = {
    ...task,
    status: 'failed',
    result: undefined,
    error: { code: 'image_output_size_mismatch', message: 'old failure' },
  }
  expect(sanitizeImageTask(oldFailure)).toMatchObject({
    status: 'failed',
    error: { code: 'image_output_size_mismatch' },
  })
  expect(sanitizeImageTask(oldFailure)?.result).toBeUndefined()
})

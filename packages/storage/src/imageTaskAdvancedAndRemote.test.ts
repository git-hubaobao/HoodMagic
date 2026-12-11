import { createImageTask } from '@hoodmagic/image-core'
import { expect, it } from 'vitest'
import { sanitizeImageTask } from './imageTaskArtifactData'
const task = () => createImageTask({ providerProfileId: 'p', modelConfigId: 'm', upstreamModel: 'kling-v3', configurationFingerprint: 'frozen-account-and-contract', prompt: 'Tree', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, advancedOptions: { watermark: false, negativePrompt: 'blur' }, origin: { kind: 'chat', workspaceItemId: 'w' } }, { taskId: 'local-1' })
it('round trips typed advanced options and safe remote task identity', () => {
  const original = { ...task(), remoteTask: { providerTaskId: 'remote-1', operation: 'kling-image-generation' } }
  expect(sanitizeImageTask(JSON.parse(JSON.stringify(original)))).toEqual(original)
})
it('preserves explicit video-to-image intent through task restore without private source locations', () => {
  const original = task()
  const videoInputReceipt = '37f8e64e-0121-43d1-adef-427e912f02ed'
  original.request = { ...original.request, upstreamModelSnapshot: 'gemini-3.1-flash-image', advancedOptions: { videoInputReceipt }, generationMode: 'video_to_image' }
  expect(sanitizeImageTask(JSON.parse(JSON.stringify(original)))).toEqual(original)
  const forged = { ...original, request: { ...original.request, advancedOptions: { videoInputReceipt: 'https://example.test/private.mp4' } } }
  expect(sanitizeImageTask(forged)).toBeUndefined()
  const falseMode = { ...original, request: { ...original.request, advancedOptions: {}, generationMode: 'video_to_image' } }
  expect(sanitizeImageTask(falseMode)?.request.generationMode).toBeUndefined()
})

it('rejects arbitrary remote URLs/secrets and unknown persisted advanced options', () => {
  expect(sanitizeImageTask({ ...task(), remoteTask: { providerTaskId: 'https://evil.example', operation: 'kling-image-generation' } })).toBeUndefined()
  const original = task()
  expect(sanitizeImageTask({ ...original, request: { ...original.request, advancedOptions: { apiKey: 'not-allowed' } } })).toBeUndefined()
})

it.each(['xhigh','max'] as const)('preserves exact2.5 quality %s and stream intent without persisting preview payloads', quality=>{
 const original=task()
 original.request={...original.request,upstreamModelSnapshot:'gpt-image-2.5-flare',quality,advancedOptions:{stream:true,partialImages:2}}
 expect(sanitizeImageTask(JSON.parse(JSON.stringify({...original,preview:{dataUrl:'temporary-only'}})))).toEqual(original)
 expect(sanitizeImageTask({...original,request:{...original.request,quality:'unreviewed'}})).toBeUndefined()
})

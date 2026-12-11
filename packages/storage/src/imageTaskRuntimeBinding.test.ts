import { createImageTask } from '@hoodmagic/image-core'
import { expect, it } from 'vitest'
import { sanitizeImageTask } from './imageTaskArtifactData'

const binding = {
  providerProfileId: 'google-profile',
  modelConfigId: 'google-model',
  providerConnectionId: 'google-connection',
  adapterId: 'google.gemini-images' as const,
  contractVersion: 1 as const,
  upstreamModel: 'gemini-3-pro-image-preview',
  capabilityFingerprint: 'a'.repeat(64),
}
const task = () =>
  createImageTask(
    {
      providerProfileId: binding.providerProfileId,
      modelConfigId: binding.modelConfigId,
      upstreamModel: binding.upstreamModel,
      configurationFingerprint: 'configuration-snapshot',
      runtimeBinding: binding,
      prompt: 'A ceramic cup',
      size: '1536x2048',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
      parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
      origin: { kind: 'chat', workspaceItemId: 'workspace' },
    },
    { taskId: 'native-google-task' },
  )

it('retains the safe native adapter identity through repeated task serialization', () => {
  const restored = sanitizeImageTask(JSON.parse(JSON.stringify(task())))
  expect(restored?.request.runtimeBinding).toEqual(binding)
  expect(sanitizeImageTask(JSON.parse(JSON.stringify(restored)))).toEqual(restored)
})

it.each([
  { ...binding, providerProfileId: 'other-profile' },
  { ...binding, modelConfigId: 'other-model' },
  { ...binding, upstreamModel: 'other-upstream' },
  { ...binding, adapterId: 'unreviewed.images' },
  { ...binding, capabilityFingerprint: 'invalid' },
  { ...binding, apiKey: 'must-never-persist' },
])('rejects a malformed or cross-model binding instead of silently changing its output contract', (runtimeBinding) => {
  const source = task()
  expect(sanitizeImageTask({ ...source, request: { ...source.request, runtimeBinding } })).toBeUndefined()
})

it('preserves legacy tasks without a binding', () => {
  const source = task()
  const { runtimeBinding: _snapshot, ...legacyRequest } = source.request
  expect(sanitizeImageTask({ ...source, request: legacyRequest })?.request).toEqual(legacyRequest)
})


it.each(['512px','1k'] as const)('persists low native tier %s with independent Interactions identity',resolutionTier=>{
  const source=task()
  const nativeBinding={...binding,adapterId:'google.gemini-interactions' as const,upstreamModel:'gemini-3.1-flash-lite-image'}
  const native={...source,request:{...source.request,upstreamModelSnapshot:nativeBinding.upstreamModel,runtimeBinding:nativeBinding,size:resolutionTier==='512px'?'448x600':'864x1184',parameterSelection:{aspectRatio:'3:4' as const,resolutionTier}}}
  const restored=sanitizeImageTask(JSON.parse(JSON.stringify(native)))
  expect(restored?.request.runtimeBinding).toEqual(nativeBinding)
  expect(restored?.request.parameterSelection).toEqual({aspectRatio:'3:4',resolutionTier})
  expect(sanitizeImageTask(JSON.parse(JSON.stringify(restored)))).toEqual(restored)
})

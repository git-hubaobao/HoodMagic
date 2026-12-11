import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  showOpenDialog: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, callback: (...args: unknown[]) => unknown) => mocks.handlers.set(channel, callback),
  },
  dialog: { showOpenDialog: mocks.showOpenDialog },
}))

import { VOICE_RESOURCE_IPC_CHANNELS } from '../../../../shared/ipc/voiceResources'
import { registerVoiceResourceIpc } from './registerVoiceResourceIpc'
import type { VoiceResourceService } from './VoiceResourceService'

beforeEach(() => {
  mocks.handlers.clear()
  mocks.showOpenDialog.mockReset()
})

it('accepts only resource intent and keeps native source paths and service errors inside Main', async () => {
  const clone = vi.fn(async () => {
    throw new Error('C:\\private-source.wav fixture-key')
  })
  const service = { getCloneRequirements: vi.fn(async () => ({ requiresConsentAudio: false })), clone, list: vi.fn(async () => []), sync: vi.fn(), setEnabled: vi.fn() }
  registerVoiceResourceIpc(service as unknown as VoiceResourceService)
  const handler = mocks.handlers.get(VOICE_RESOURCE_IPC_CHANNELS.clone)
  if (!handler) throw new Error('Missing voice IPC handler')
  await expect(
    handler({}, { modelConfigId: 'model', voiceId: 'Voice1234', label: 'Voice', consentConfirmed: true, expectedScope: 'scope-0123456789abcdef', filePath: 'C:\\injected.wav' }),
  ).rejects.toThrow('invalid')
  expect(mocks.showOpenDialog).not.toHaveBeenCalled()
  mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['C:\\private-source.wav'] })
  await expect(handler({}, { modelConfigId: 'model', voiceId: 'Voice1234', label: 'Voice', consentConfirmed: true, expectedScope: 'scope-0123456789abcdef' })).rejects.toThrow(
    'Voice resource operation failed',
  )
  expect(clone).toHaveBeenCalledWith('model', 'Voice1234', 'Voice', 'C:\\private-source.wav', 'scope-0123456789abcdef', undefined, undefined)
  mocks.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
  await expect(handler({}, { modelConfigId: 'model', voiceId: 'Voice1234', label: 'Voice', consentConfirmed: true, expectedScope: 'scope-0123456789abcdef' })).resolves.toEqual([])
  expect(clone).toHaveBeenCalledTimes(1)
})

it('designs a voice only from explicit text intent without opening a source dialog', async () => {
  const design = vi.fn(async () => [{ voiceId: 'DesignedOne' }])
  const service = { getCloneRequirements: vi.fn(async () => ({ requiresConsentAudio: false })), design, list: vi.fn(), clone: vi.fn(), sync: vi.fn(), setEnabled: vi.fn() }
  registerVoiceResourceIpc(service as unknown as VoiceResourceService)
  const handler = mocks.handlers.get(VOICE_RESOURCE_IPC_CHANNELS.design)!
  const request = { modelConfigId: 'model', voiceId: 'DesignedOne', label: 'Designed voice', prompt: 'Warm and clear', previewText: 'Hello there.', expectedScope: 'scope-0123456789abcdef' }
  await expect(handler({}, request)).resolves.toEqual([{ voiceId: 'DesignedOne' }])
  expect(design).toHaveBeenCalledWith('model', 'DesignedOne', 'Designed voice', 'Warm and clear', 'Hello there.', 'scope-0123456789abcdef')
  expect(mocks.showOpenDialog).not.toHaveBeenCalled()
  await expect(handler({}, { ...request, filePath: 'injected.wav' })).rejects.toThrow('invalid')
  await expect(handler({}, { ...request, prompt: '' })).rejects.toThrow('invalid')
  await expect(handler({}, { ...request, previewText: 3 })).rejects.toThrow('invalid')
  expect(design).toHaveBeenCalledTimes(1)
  design.mockRejectedValueOnce(new Error('private-provider-secret'))
  await expect(handler({}, request)).rejects.toThrow('Voice resource operation failed')
})

it('requires captured scope on both mutations and exposes a read-only scope lookup', async () => {
  const service = { getCloneRequirements: vi.fn(async () => ({ requiresConsentAudio: false })), getScope: vi.fn(async () => 'scope-0123456789abcdef'), clone: vi.fn(), design: vi.fn(), list: vi.fn() }
  registerVoiceResourceIpc(service as unknown as VoiceResourceService)
  await expect(mocks.handlers.get(VOICE_RESOURCE_IPC_CHANNELS.getScope)!({}, { modelConfigId: 'model' })).resolves.toBe('scope-0123456789abcdef')
  expect(service.getScope).toHaveBeenCalledWith('model')
  const clone = mocks.handlers.get(VOICE_RESOURCE_IPC_CHANNELS.clone)!
  const design = mocks.handlers.get(VOICE_RESOURCE_IPC_CHANNELS.design)!
  await expect(clone({}, { modelConfigId: 'model', voiceId: 'Voice1234', label: 'Voice', consentConfirmed: true })).rejects.toThrow('scope')
  await expect(design({}, { modelConfigId: 'model', voiceId: 'Voice1234', label: 'Voice', prompt: 'Clear', previewText: 'Hello' })).rejects.toThrow('invalid')
  await expect(clone({}, { modelConfigId: 'model', voiceId: 'Voice1234', label: 'Voice', consentConfirmed: true, expectedScope: ' ' })).rejects.toThrow('scope')
  expect(mocks.showOpenDialog).not.toHaveBeenCalled()
  expect(service.clone).not.toHaveBeenCalled(); expect(service.design).not.toHaveBeenCalled()
})

it('preserves the captured scope across the native source picker instead of silently refreshing it', async () => {
  const service = { getCloneRequirements: vi.fn(async () => ({ requiresConsentAudio: false })), getScope: vi.fn(async () => 'new-scope'), clone: vi.fn(async () => []), list: vi.fn() }
  registerVoiceResourceIpc(service as unknown as VoiceResourceService)
  mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['C:/source.wav'] })
  await mocks.handlers.get(VOICE_RESOURCE_IPC_CHANNELS.clone)!({}, { modelConfigId: 'model', voiceId: 'Voice1234', label: 'Voice', consentConfirmed: true, expectedScope: 'old-scope' })
  expect(service.clone).toHaveBeenCalledWith('model', 'Voice1234', 'Voice', 'C:/source.wav', 'old-scope', undefined, undefined)
  expect(service.getScope).not.toHaveBeenCalled()
})

it('requires explicit consent and keeps the second Google recording native-only with cancellation before POST', async () => {
  const service = { getCloneRequirements: vi.fn(async()=>({requiresConsentAudio:true})), clone:vi.fn(async()=>[]), list:vi.fn(async()=>[]) }
  registerVoiceResourceIpc(service as unknown as VoiceResourceService)
  const handler=mocks.handlers.get(VOICE_RESOURCE_IPC_CHANNELS.clone)!
  const request={modelConfigId:'model',voiceId:'GoogleVoice1',label:'Google',expectedScope:'captured',consentConfirmed:true,source:{kind:'asset',assetId:'asset',contentHash:'a'.repeat(64)}}
  await expect(handler({},{...request,consentConfirmed:false})).rejects.toThrow('invalid')
  expect(mocks.showOpenDialog).not.toHaveBeenCalled()
  mocks.showOpenDialog.mockResolvedValueOnce({canceled:true,filePaths:[]})
  expect(await handler({},request)).toEqual([])
  expect(service.clone).not.toHaveBeenCalled()
  mocks.showOpenDialog.mockResolvedValueOnce({canceled:false,filePaths:['C:/consent.wav']})
  await handler({},request)
  expect(service.clone).toHaveBeenCalledWith('model','GoogleVoice1','Google',request.source,'captured',undefined,'C:/consent.wav')
})

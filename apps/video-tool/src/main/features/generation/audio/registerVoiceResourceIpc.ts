import { dialog, ipcMain } from 'electron'
import { type VoiceCloneSource, VOICE_RESOURCE_IPC_CHANNELS } from '../../../../shared/ipc/voiceResources'
import type { VoiceResourceService } from './VoiceResourceService'

export const registerVoiceResourceIpc = (service: VoiceResourceService): void => {
  const guarded = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation()
    } catch {
      throw new Error('Voice resource operation failed. Synchronize the resource state before creating another voice.')
    }
  }
  const parse = (value: unknown, enabled = false) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Voice request is invalid.')
    const request = value as Record<string, unknown>
    if (
      Object.keys(request).some(
        (key) => !(enabled ? ['modelConfigId', 'voiceId', 'enabled'] : ['modelConfigId']).includes(key),
      ) ||
      typeof request.modelConfigId !== 'string'
    )
      throw new TypeError('Voice request is invalid.')
    return request
  }
  const expectedScope = (value: unknown): string => {
    if (typeof value !== 'string' || !value || value.trim() !== value || value.length > 256 || [...value].some((character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127)) throw new TypeError('Voice request scope is invalid.')
    return value
  }

  for (const action of ['preview', 'deleteRemote'] as const) ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS[action], async (_event, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Voice request is invalid.')
    const request = value as Record<string, unknown>
    const allowed = action === 'preview' ? ['modelConfigId','voiceId','expectedScope'] : ['modelConfigId','voiceId','expectedScope','confirmed']
    if (Object.keys(request).some(key => !allowed.includes(key)) || typeof request.modelConfigId !== 'string' || typeof request.voiceId !== 'string' ||
      (action === 'deleteRemote' && request.confirmed !== true)) throw new TypeError('Voice request is invalid.')
    const scope = expectedScope(request.expectedScope)
    return action === 'preview'
      ? guarded(() => service.preview(request.modelConfigId as string, request.voiceId as string, scope))
      : guarded(() => service.deleteRemote(request.modelConfigId as string, request.voiceId as string, scope, true))
  })

  ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS.cloneRequirements, (_event, value: unknown) => guarded(() => service.getCloneRequirements(parse(value).modelConfigId as string)))
  ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS.getScope, (_event, value: unknown) =>
    guarded(() => service.getScope(parse(value).modelConfigId as string)),
  )
  ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS.design, async (_event, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Voice request is invalid.')
    const request = value as Record<string, unknown>
    const keys = ['modelConfigId', 'voiceId', 'label', 'prompt', 'previewText', 'expectedScope'] as const
    if (Object.keys(request).some((key) => !keys.includes(key as typeof keys[number])) ||
      keys.some((key) => typeof request[key] !== 'string' || !request[key].trim() || request[key].length > 10000))
      throw new TypeError('Voice request is invalid.')
    return guarded(() => service.design(
      request.modelConfigId as string, request.voiceId as string, request.label as string,
      request.prompt as string, request.previewText as string, expectedScope(request.expectedScope),
    ))
  })
  ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS.clone, async (_event, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Voice request is invalid.')
    const request = value as Record<string, unknown>
    if (
      Object.keys(request).some((key) => !['modelConfigId', 'voiceId', 'label', 'expectedScope', 'previewText', 'source', 'consentConfirmed'].includes(key)) ||
      typeof request.modelConfigId !== 'string' ||
      typeof request.voiceId !== 'string' ||
      typeof request.label !== 'string' || request.consentConfirmed !== true || (request.previewText !== undefined && typeof request.previewText !== 'string')
    )
      throw new TypeError('Voice request is invalid.')
    const scope = expectedScope(request.expectedScope)
    const requirements = await service.getCloneRequirements(request.modelConfigId)
    let consentFilePath: string | undefined
    const selectConsent = async (): Promise<boolean> => {
      if (!requirements.requiresConsentAudio) return true
      const consent = await dialog.showOpenDialog({ title: '选择同一成年说话人的真实授权录音 WAV（逐字朗读授权声明）', properties: ['openFile'], filters: [{ name: '授权录音 WAV', extensions: ['wav'] }] })
      consentFilePath = consent.filePaths[0]
      return !consent.canceled && !!consentFilePath
    }
    if (request.source !== undefined) {
      if (!request.source || typeof request.source !== 'object' || Array.isArray(request.source)) throw new TypeError('Voice source identity is invalid.')
      const source = request.source as Record<string, unknown>
      const fields = source.kind === 'library_entry' ? ['kind','entryId','placementId','expectedRevision'] :
        source.kind === 'asset' ? ['kind','assetId','contentHash'] :
        source.kind === 'generation_artifact' ? ['kind','workflowId','nodeId','runId','artifactId'] : []
      if (!fields.length || Object.keys(source).some(key => !fields.includes(key)) || fields.some(key =>
        key === 'expectedRevision' ? !Number.isSafeInteger(source[key]) || Number(source[key]) < 1 :
        typeof source[key] !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(source[key] as string)) ||
        (source.kind === 'asset' && !/^[a-f0-9]{64}$/u.test(String(source.contentHash)))) throw new TypeError('Voice source identity is invalid.')
      if (!await selectConsent()) return service.list(request.modelConfigId)
      return guarded(() => service.clone(request.modelConfigId as string, request.voiceId as string, request.label as string, source as VoiceCloneSource, scope, request.previewText as string | undefined, consentFilePath))
    }
    const result = await dialog.showOpenDialog({
      title: '选择用于复刻的音频（按当前服务样本规则校验）',
      properties: ['openFile'],
      filters: [{ name: '音频', extensions: ['mp3', 'wav', 'm4a'] }],
    })
    if (result.canceled || !result.filePaths[0] || !await selectConsent()) return service.list(request.modelConfigId)
    return guarded(() =>
      service.clone(
        request.modelConfigId as string,
        request.voiceId as string,
        request.label as string,
        result.filePaths[0] as string,
        scope,
        request.previewText as string | undefined,
        consentFilePath,
      ),
    )
  })
  ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS.list, (_event, value: unknown) =>
    service.list(parse(value).modelConfigId as string),
  )
  ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS.sync, (_event, value: unknown) =>
    guarded(() => service.sync(parse(value).modelConfigId as string)),
  )
  ipcMain.handle(VOICE_RESOURCE_IPC_CHANNELS.setEnabled, (_event, value: unknown) => {
    const request = parse(value, true)
    return service.setEnabled(request.modelConfigId as string, request.voiceId as string, request.enabled as boolean)
  })
}

import { ARK_PORTRAIT_CHANNEL, type ArkPortraitApi, type ArkPortraitResponse } from '../shared/ipc/arkPortraits'

export const createArkPortraitApi = (ipc: { invoke(channel: string, request: unknown): Promise<unknown> }): ArkPortraitApi => ({
  arkPortraitOperation: async request => {
    const response = await ipc.invoke(ARK_PORTRAIT_CHANNEL, request) as { ok: boolean; value?: ArkPortraitResponse; code?: string }
    if (!response?.ok || !response.value) throw { code: response?.code ?? 'ark_portrait_operation_failed' }
    return response.value
  },
})

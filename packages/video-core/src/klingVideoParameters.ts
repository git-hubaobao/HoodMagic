import { parseKlingEditSessionSettings } from './klingEditSession'
import type { VideoGenerationMode, VideoOperationParameters } from './shared/types/videoGenerationPrimitives'

export type KlingVideoParameters = NonNullable<VideoOperationParameters['kling']>
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
export const parseKlingVideoParameters = (value: unknown): KlingVideoParameters | undefined => {
  if (!record(value) || Object.keys(value).some(key => !['multiShot', 'audio', 'elements', 'editSession'].includes(key))) return undefined
  if (value.multiShot !== undefined && typeof value.multiShot !== 'boolean') return undefined
  if (value.audio !== undefined && !['native', 'original', 'off'].includes(String(value.audio))) return undefined
  let editSession: KlingVideoParameters['editSession']
  if (value.editSession !== undefined) {
    try { editSession = parseKlingEditSessionSettings(value.editSession) } catch { return undefined }
  }
  const elements: NonNullable<KlingVideoParameters['elements']>[number][] = []
  if (value.elements !== undefined) {
    if (!Array.isArray(value.elements) || value.elements.length > 7 || Object.keys(value.elements).length !== value.elements.length) return undefined
    for (const element of value.elements) {
      if (!record(element) || Object.keys(element).length !== 2 || typeof element.receiptId !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/u.test(element.receiptId) ||
        typeof element.alias !== 'string' || !/^[\p{L}\p{N}_-]{1,64}$/u.test(element.alias) || /^(image|video)_\d+$/u.test(element.alias) ||
        elements.some(old => old.receiptId === element.receiptId || old.alias.includes(element.alias as string) || (element.alias as string).includes(old.alias))) return undefined
      elements.push({ receiptId: element.receiptId, alias: element.alias })
    }
  }
  return {
    ...(editSession === undefined ? {} : { editSession }),
    ...(value.multiShot === undefined ? {} : { multiShot: value.multiShot as boolean }),
    ...(value.audio === undefined ? {} : { audio: value.audio as NonNullable<KlingVideoParameters['audio']> }),
    ...(value.elements === undefined ? {} : { elements }),
  }
}
/** Nominal receipt count only; Main revalidates account, type, state and native joint limits before submission. */
export const klingVideoElementCount = (model: string, mode: VideoGenerationMode, parameters?: KlingVideoParameters): number =>
  (model === 'kling-video-o1' && ['reference', 'edit', 'extend'].includes(mode) ||
   model === 'kling-3.0-omni' && ['first_frame', 'first_last_frame', 'reference', 'edit'].includes(mode) ||
   model === 'kling-3.0' && ['first_frame', 'first_last_frame'].includes(mode)) ? parameters?.elements?.length ?? 0 : 0

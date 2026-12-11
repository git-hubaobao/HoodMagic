import { generationOwnerIdentity } from '@hoodmagic/generation-core'
import type { ChatAudioDraft, ChatAudioModeDraft, ChatAudioParameterState, ChatAudioReferenceSelection } from './chatAudio'
import { libraryRecord, WorkbenchInputError } from './libraryValidation'

const utf8 = new TextEncoder()
const fail = (code: string, message: string): never => { throw new WorkbenchInputError(code, message) }
export const chatAudioIdentity = (value: unknown): string => generationOwnerIdentity(value, 'Chat audio identity')
export const chatAudioRevision = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return fail('invalid_chat_audio_revision', 'The Chat audio revision is invalid.')
  return value
}
const text = (value: unknown, limit: number): string => {
  if (typeof value !== 'string' || value.length > limit || value.includes('\u0000') || /[\uD800-\uDFFF]/u.test(value)) return fail('invalid_chat_audio_text', 'Audio draft text is invalid or exceeds its size limit.')
  return value
}
const keys = (value: Record<string, unknown>, allowed: readonly string[]) => { if (Object.keys(value).some((key) => !allowed.includes(key))) fail('invalid_chat_audio_draft', 'The Chat audio draft contains an unsupported field.') }
export const parseChatAudioParameters = (value: unknown): ChatAudioParameterState => {
  if (!libraryRecord(value) || !libraryRecord(value.values)) return fail('invalid_chat_audio_parameters', 'Audio parameters are invalid.')
  keys(value, ['schemaId', 'values'])
  const schemaId = chatAudioIdentity(value.schemaId), values: Record<string, boolean | number | string> = {}
  const entries = Object.entries(value.values)
  if (entries.length > 8) return fail('invalid_chat_audio_parameters', 'Too many audio parameters were supplied.')
  for (const [key, item] of entries) {
    if (!/^[a-z][A-Za-z0-9]{0,47}$/u.test(key) || /secret|token|credential|apiKey|url|path|base64/iu.test(key)) return fail('invalid_chat_audio_parameters', 'Audio parameters cannot contain credentials or paths.')
    if (typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item)) values[key] = item
    else if (typeof item === 'string' && item.length <= 256 && !item.includes('\u0000') && !/^(?:https?:|file:|data:|[A-Za-z]:[\\/]|\/)/iu.test(item)) values[key] = item
    else return fail('invalid_chat_audio_parameters', 'An audio parameter is not a bounded primitive value.')
  }
  const result = { schemaId, values }
  if (utf8.encode(JSON.stringify(result)).byteLength > 2048) return fail('invalid_chat_audio_parameters', 'Audio parameters exceed their serialized size limit.')
  return Object.freeze({ schemaId, values: Object.freeze(values) })
}
export const parseChatAudioReference = (value: unknown): ChatAudioReferenceSelection => {
  if (!libraryRecord(value)) return fail('invalid_chat_audio_reference', 'Choose a library reference.')
  keys(value, ['entryId', 'placementId', 'expectedRevision'])
  return Object.freeze({ entryId: chatAudioIdentity(value.entryId), placementId: chatAudioIdentity(value.placementId), expectedRevision: chatAudioRevision(value.expectedRevision) })
}
const modeDraft = (value: unknown): ChatAudioModeDraft => {
  if (!libraryRecord(value)) return fail('invalid_chat_audio_draft', 'An audio mode draft is required.')
  keys(value, ['prompt', 'modelConfigId', 'parameterState', 'references', 'lyrics', 'instrumental', 'musicInputMode', 'speechInstruction'])
  if (!Array.isArray(value.references) || value.references.length > 4 || typeof value.instrumental !== 'boolean' || !['description', 'lyrics', 'auto_lyrics'].includes(String(value.musicInputMode))) return fail('invalid_chat_audio_draft', 'The audio mode draft is invalid.')
  const references = value.references.map(parseChatAudioReference)
  if (new Set(references.map((reference) => reference.entryId)).size !== references.length) return fail('invalid_chat_audio_reference', 'A reference was selected more than once.')
  return Object.freeze({ prompt: text(value.prompt, 9_999), modelConfigId: value.modelConfigId === null ? null : chatAudioIdentity(value.modelConfigId), ...(value.parameterState === undefined ? {} : { parameterState: parseChatAudioParameters(value.parameterState) }), references: Object.freeze(references), lyrics: text(value.lyrics, 12_000), instrumental: value.instrumental, musicInputMode: value.musicInputMode as ChatAudioModeDraft['musicInputMode'], speechInstruction: text(value.speechInstruction, 2_000) })
}
const emptyModeDraft = (instrumental = false): ChatAudioModeDraft => ({ prompt: '', modelConfigId: null, references: [], lyrics: '', instrumental, musicInputMode: 'description', speechInstruction: '' })
export const parseChatAudioDraft = (value: unknown): ChatAudioDraft => {
  if (!libraryRecord(value) || (value.version !== 1 && value.version !== 2) || !['speech', 'music', 'video_to_sound', 'text_to_sound'].includes(String(value.mode))) return fail('invalid_chat_audio_draft', 'An independent Chat audio draft is required.')
  keys(value, ['version', 'mode', 'speech', 'music', 'video_to_sound', 'text_to_sound'])
  if (value.version === 1 && value.mode !== 'speech' && value.mode !== 'music') return fail('invalid_chat_audio_draft', 'New audio operations require draft version 2.')
  return Object.freeze({ version: 2, mode: value.mode as ChatAudioDraft['mode'], speech: modeDraft(value.speech), music: modeDraft(value.music), video_to_sound: modeDraft(value.video_to_sound ?? emptyModeDraft()), text_to_sound: modeDraft(value.text_to_sound ?? emptyModeDraft()) })
}
export const createChatAudioDraft = (): ChatAudioDraft => {
  return parseChatAudioDraft({ version: 2, mode: 'speech', speech: emptyModeDraft(), music: emptyModeDraft(true), video_to_sound: emptyModeDraft(), text_to_sound: emptyModeDraft() })
}

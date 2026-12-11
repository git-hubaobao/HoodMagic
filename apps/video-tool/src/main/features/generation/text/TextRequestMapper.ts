import type { GenerationRun, JsonObject } from '@hoodmagic/generation-core'
import {
  sanitizeTextAttachments,
  textGenerationInputLimits,
  type WorkflowTextGenerationAttachment,
} from '@hoodmagic/video-core'
import { parseTextExecutionScope, type TextExecutionScope } from './TextExecutionScope'

export type TextMessage = Readonly<{
  role: 'assistant' | 'system' | 'user'
  content: string
}>

type TextImageAttachment = Extract<WorkflowTextGenerationAttachment, { kind: 'image' }>

export const TEXT_RUNTIME_ADAPTER_IDS = Object.freeze([
  'google.gemini-text',
  'minimax.responses', 'minimax.anthropic',
  'openai.chat-completions',
  'minimax.chat-completions',
  'bailian.chat-completions', 'bailian.responses', 'bailian.anthropic', 'bailian.dashscope',
  'deepseek.chat-completions',
  'volcengine.ark-chat-completions',
] as const)

export type TextRuntimeAdapterId = (typeof TEXT_RUNTIME_ADAPTER_IDS)[number]

export const isTextRuntimeAdapterId = (value: unknown): value is TextRuntimeAdapterId =>
  typeof value === 'string' && TEXT_RUNTIME_ADAPTER_IDS.includes(value as TextRuntimeAdapterId)

export type PreparedTextGenerationRequest = Readonly<{
  runId: string
  providerId: string
  model: string
  runtimeBinding?: TextRuntimeBindingSnapshot
  messages: readonly TextMessage[]
  /** Optional persisted node body, deliberately separate from the generation instruction. */
  documentText?: string
  remoteConversationReceipt?: string
  /** Empty when the legacy or direct gateway request has no attachments. */
  attachments?: readonly WorkflowTextGenerationAttachment[]
  content?: readonly import('../../../media/openAiLlm').OpenAiLlmContentPart[]
  /** Main-resolved bytes only; never accepted from Renderer or persisted in workflow data. */
  nativeMedia?: readonly import('../../../media/nativeTextMediaContract').NativeTextMediaPart[]
  transcriptionDependencies?: readonly Readonly<{ inputId: string; runtimeBinding: TextRuntimeBindingSnapshot; maxTokens: number }>[]
  temperature?: number
  maxTokens: number
  effectiveConfiguration: JsonObject
}>

export type TextRuntimeBindingSnapshot = Readonly<{
  executionScope?: TextExecutionScope
  modelConfigId: string
  providerProfileId: string
  providerConnectionId: string
  adapterId: TextRuntimeAdapterId
  contractVersion: 1
  upstreamModel: string
}>

const recordValue = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`)
  }
  return value as Record<string, unknown>
}

const nonBlankString = (value: unknown, label: string, maximum: number): string => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
  if (value.length > maximum) throw new Error(`${label} exceeds ${maximum} characters.`)
  return value
}

const INPUT_ID = /^[a-f0-9]{64}$/u

const hasExactKeys = (
  value: Record<string, unknown>,
  keys: readonly string[],
  optional: readonly string[] = [],
): boolean =>
  keys.every((key) => Object.hasOwn(value, key)) &&
  Object.keys(value).every((key) => keys.includes(key) || optional.includes(key))

const parseAttachments = (input: Record<string, unknown>): readonly WorkflowTextGenerationAttachment[] => {
  if (input.attachments === undefined) return Object.freeze([])
  if (!Array.isArray(input.attachments) || input.attachments.length > textGenerationInputLimits.maxAttachments) {
    throw new Error(`Text attachments must contain at most ${textGenerationInputLimits.maxAttachments} entries.`)
  }
  let markdownAttachments = 0
  let markdownCharacters = 0
  const attachments = input.attachments.map((value, index) => {
    const attachment = recordValue(value, `inputSnapshot.attachments[${index}]`)
    const inputId = nonBlankString(attachment.inputId, `inputSnapshot.attachments[${index}].inputId`, 64)
    if (
      !INPUT_ID.test(inputId) ||
      attachment.contentHash !== inputId ||
      attachment.contentIdentity !== `sha256:${inputId}`
    ) {
      throw new Error(`inputSnapshot.attachments[${index}] has an invalid content identity.`)
    }
    if (attachment.kind === 'image') {
      if (
        !hasExactKeys(
          attachment,
          ['kind', 'inputId', 'contentHash', 'contentIdentity', 'mimeType', 'width', 'height', 'sizeBytes'],
          ['name'],
        ) ||
        (attachment.name !== undefined &&
          (typeof attachment.name !== 'string' || !attachment.name.trim() || attachment.name.length > 500)) ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(attachment.mimeType as string) ||
        !Number.isSafeInteger(attachment.width) ||
        (attachment.width as number) < 1 ||
        !Number.isSafeInteger(attachment.height) ||
        (attachment.height as number) < 1 ||
        !Number.isSafeInteger(attachment.sizeBytes) ||
        (attachment.sizeBytes as number) < 1 ||
        (attachment.sizeBytes as number) > 25 * 1024 * 1024
      ) {
        throw new Error(`inputSnapshot.attachments[${index}] is invalid.`)
      }
      return Object.freeze({
        kind: 'image' as const,
        inputId,
        contentHash: inputId,
        contentIdentity: `sha256:${inputId}`,
        ...(attachment.name === undefined ? {} : { name: attachment.name as string }),
        mimeType: attachment.mimeType as TextImageAttachment['mimeType'],
        width: attachment.width as number,
        height: attachment.height as number,
        sizeBytes: attachment.sizeBytes as number,
      })
    }
    if (attachment.kind === 'video' || attachment.kind === 'audio' || attachment.kind === 'document') {
      const parsed = sanitizeTextAttachments([attachment])?.[0]
      if (!parsed) throw new Error(`inputSnapshot.attachments[${index}] has an invalid media descriptor.`)
      if (parsed.kind === 'document') { markdownAttachments += 1; markdownCharacters += parsed.characterCount }
      return parsed
    }
    if (
      attachment.kind !== 'markdown' ||
      !hasExactKeys(attachment, [
        'kind',
        'inputId',
        'contentHash',
        'contentIdentity',
        'name',
        'sizeBytes',
        'characterCount',
      ]) ||
      typeof attachment.name !== 'string' ||
      !attachment.name.trim() ||
      attachment.name.length > 500 ||
      !Number.isSafeInteger(attachment.sizeBytes) ||
      (attachment.sizeBytes as number) < 1 ||
      (attachment.sizeBytes as number) > textGenerationInputLimits.maxMarkdownBytes ||
      !Number.isSafeInteger(attachment.characterCount) ||
      (attachment.characterCount as number) < 1 ||
      (attachment.characterCount as number) > textGenerationInputLimits.maxMarkdownCharacters
    ) {
      throw new Error(`inputSnapshot.attachments[${index}] is invalid.`)
    }
    markdownAttachments += 1
    markdownCharacters += attachment.characterCount as number
    return Object.freeze({
      kind: 'markdown' as const,
      inputId,
      contentHash: inputId,
      contentIdentity: `sha256:${inputId}`,
      name: attachment.name,
      sizeBytes: attachment.sizeBytes as number,
      characterCount: attachment.characterCount as number,
    })
  })
  if (
    markdownAttachments > textGenerationInputLimits.maxMarkdownAttachments ||
    markdownCharacters > textGenerationInputLimits.maxTotalInputCharacters
  ) {
    throw new Error('Text Markdown attachments exceed the allowed context limits.')
  }
  return Object.freeze(attachments)
}

const parseMessages = (input: Record<string, unknown>): readonly TextMessage[] => {
  if (Array.isArray(input.messages)) {
    if (input.messages.length === 0 || input.messages.length > 128) {
      throw new Error('Text messages must contain between 1 and 128 entries.')
    }
    return Object.freeze(
      input.messages.map((value, index) => {
        const message = recordValue(value, `inputSnapshot.messages[${index}]`)
        if (message.role !== 'assistant' && message.role !== 'system' && message.role !== 'user') {
          throw new Error(`inputSnapshot.messages[${index}].role is invalid.`)
        }
        return Object.freeze({
          role: message.role,
          content: nonBlankString(message.content, `inputSnapshot.messages[${index}].content`, 100_000),
        })
      }),
    )
  }
  return Object.freeze([
    Object.freeze({
      role: 'user' as const,
      content: nonBlankString(input.prompt, 'inputSnapshot.prompt', 100_000),
    }),
  ])
}

const parseDocumentText = (input: Record<string, unknown>): string | undefined => {
  if (input.documentText === undefined) return undefined
  return nonBlankString(input.documentText, 'inputSnapshot.documentText', 200_000)
}

export class TextRequestMapper {
  map(run: GenerationRun): PreparedTextGenerationRequest {
    if (run.mediaKind !== 'text') throw new Error(`Run ${run.id} is not a text generation run.`)
    const input = recordValue(run.inputSnapshot, 'inputSnapshot')
    const configuration = recordValue(run.configurationSnapshot, 'configurationSnapshot')
    const providerId = nonBlankString(configuration.providerId, 'configurationSnapshot.providerId', 256)
    const model = nonBlankString(configuration.model, 'configurationSnapshot.model', 512)
    const hasRuntimeBinding = Object.hasOwn(configuration, 'modelConfigId')
    const runtimeBinding = hasRuntimeBinding ? this.parseRuntimeBinding(configuration, providerId, model) : undefined
    const maxTokens = configuration.maxTokens
    if (!Number.isSafeInteger(maxTokens) || (maxTokens as number) < 1 || (maxTokens as number) > 32_768) {
      throw new Error('configurationSnapshot.maxTokens must be an integer between 1 and 32768.')
    }
    const temperature = configuration.temperature
    if (
      temperature !== undefined &&
      (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)
    ) {
      throw new Error('configurationSnapshot.temperature must be between 0 and 2.')
    }
    const effectiveConfiguration: JsonObject = Object.freeze({
      providerId,
      model,
      ...(runtimeBinding === undefined ? {} : { runtimeBinding }),
      maxTokens: maxTokens as number,
      ...(temperature === undefined ? {} : { temperature }),
    })
    const messages = parseMessages(input)
    const documentText = parseDocumentText(input)
    const attachments = parseAttachments(input)
    const transcriptionDependencies = input.transcriptionDependencies === undefined ? [] : (() => {
      if (!Array.isArray(input.transcriptionDependencies) || input.transcriptionDependencies.length > 16) throw new Error('Invalid transcription dependencies.')
      return input.transcriptionDependencies.map(value => {
        const dependency = recordValue(value, 'transcription dependency')
        const inputId = nonBlankString(dependency.inputId, 'transcription input identity', 64)
        const binding = recordValue(dependency.runtimeBinding, 'transcription binding')
        if (!INPUT_ID.test(inputId) || !attachments.some(a => a.kind === 'audio' && a.inputId === inputId && a.processing.mode === 'transcription-required' && a.processing.transcriptionModelConfigId === binding.modelConfigId)) throw new Error('Transcription dependency does not match its original.')
        if (!Number.isSafeInteger(dependency.maxTokens) || (dependency.maxTokens as number) < 1 || (dependency.maxTokens as number) > 32768) throw new Error('Invalid transcription budget.')
        return { inputId, runtimeBinding: this.parseRuntimeBinding(binding, String(binding.providerProfileId), String(binding.upstreamModel)), maxTokens: dependency.maxTokens as number }
      })
    })()
    const remoteConversationReceipt=input.remoteConversationReceipt
    if(remoteConversationReceipt!==undefined&&(typeof remoteConversationReceipt!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(remoteConversationReceipt)))throw new Error('Invalid remote conversation receipt.')
    const inputCharacters =
      messages.reduce((total, message) => total + message.content.length, 0) +
      (documentText?.length ?? 0) +
      attachments.reduce(
        (total, attachment) => total + (attachment.kind === 'markdown' || attachment.kind === 'document' ? attachment.characterCount : 0),
        0,
      )
    if (inputCharacters > textGenerationInputLimits.maxTotalInputCharacters) {
      throw new Error(`Text input exceeds ${textGenerationInputLimits.maxTotalInputCharacters} characters.`)
    }
    return Object.freeze({
      runId: run.id,
      providerId,
      model,
      ...(runtimeBinding === undefined ? {} : { runtimeBinding }),
      messages,
      ...(remoteConversationReceipt===undefined?{}:{remoteConversationReceipt}),
      ...(documentText === undefined ? {} : { documentText }),
      attachments,
      ...(transcriptionDependencies.length ? { transcriptionDependencies } : {}),
      ...(temperature === undefined ? {} : { temperature }),
      maxTokens: maxTokens as number,
      effectiveConfiguration,
    })
  }

  private parseRuntimeBinding(
    configuration: Record<string, unknown>,
    providerId: string,
    model: string,
  ): TextRuntimeBindingSnapshot {
    const required = [
      'modelConfigId',
      'providerProfileId',
      'providerConnectionId',
      'adapterId',
      'contractVersion',
      'upstreamModel',
    ] as const
    if (required.some((key) => !Object.hasOwn(configuration, key))) {
      throw new Error('configurationSnapshot runtime binding is incomplete.')
    }
    const modelConfigId = nonBlankString(configuration.modelConfigId, 'configurationSnapshot.modelConfigId', 256)
    const providerProfileId = nonBlankString(
      configuration.providerProfileId,
      'configurationSnapshot.providerProfileId',
      256,
    )
    const providerConnectionId = nonBlankString(
      configuration.providerConnectionId,
      'configurationSnapshot.providerConnectionId',
      256,
    )
    const upstreamModel = nonBlankString(configuration.upstreamModel, 'configurationSnapshot.upstreamModel', 512)
    if (
      !isTextRuntimeAdapterId(configuration.adapterId) ||
      configuration.contractVersion !== 1 ||
      providerProfileId !== providerId ||
      upstreamModel !== model
    ) {
      throw new Error('configurationSnapshot runtime binding is invalid.')
    }
    return Object.freeze({
      modelConfigId,
      providerProfileId,
      providerConnectionId,
      adapterId: configuration.adapterId,
      contractVersion: 1,
      upstreamModel,
      ...(configuration.executionScope === undefined
        ? {}
        : { executionScope: parseTextExecutionScope(configuration.executionScope) as TextExecutionScope }),
    })
  }
}

import { describe, expect, it } from 'vitest'
import { validateNativeChatToolInput } from './NativeChatToolContract'

describe('complete native Chat tool contracts', () => {
  it('describes ordinary references and explicit mask edits as different variants', () => {
    expect(() => validateNativeChatToolInput('chat_image_generate', { request: { prompt: 'Reference composition', referenceImages: [{ source: 'staged_file', referenceId: 'reference' }] } })).not.toThrow()
    expect(() => validateNativeChatToolInput('chat_image_generate', { request: { prompt: 'Edit selected pixels', editMode: 'masked_edit', referenceImages: [{ source: 'staged_file', referenceId: 'reference' }], mask: { source: 'staged_file', referenceId: 'mask' } } })).not.toThrow()
    expect(() => validateNativeChatToolInput('chat_image_generate', { request: { prompt: 'Edit', editMode: 'masked_edit', referenceImages: [{ source: 'staged_file', referenceId: 'reference' }] } })).toThrow('$.request.mask')
  })
  it.each(['provider', 'providerProfileId', 'model', 'conversationId', 'callbackUrl', 'content'])('rejects caller-controlled transport field %s at its exact path', field => {
    expect(() => validateNativeChatToolInput('chat_video_generate', { request: { prompt: 'Shot', [field]: field === 'content' ? [{ type: 'image_url', image_url: { url: 'https://example.invalid/image.png' } }] : 'forged' } })).toThrow(`$.request.${field}`)
  })
  it('rejects forged reference facts and supports real identity-only native video operations', () => {
    expect(() => validateNativeChatToolInput('chat_video_generate', { request: { prompt: 'Shot', references: [{ assetId: 'image', role: 'first_frame', expectedContentHash: 'not-a-hash' }] } })).toThrow('$.request.references[0].expectedContentHash')
    expect(() => validateNativeChatToolInput('chat_video_generate', { request: { prompt: 'Shot', mode: 'extend', primarySource: { kind: 'video_task', taskId: 'prior' }, extendDirection: 'forward', outputFormat: 'mp4', minimax: { promptExpansionMode: 'balanced' }, kling: { multiShot: true }, bailian: { promptExtend: true } } })).not.toThrow()
  })
  it('validates every native audio mode and parameter-state primitive without accepting hidden workflow state', () => {
    const mode = { prompt: 'Natural narration', modelConfigId: null, parameterState: { schemaId: 'speech', values: { speed: 1, voiceId: 'local', normalize: true } }, references: [], lyrics: '', instrumental: false, musicInputMode: 'description', speechInstruction: '' }
    const draft = { version: 2, mode: 'speech', speech: mode, music: mode, video_to_sound: mode, text_to_sound: mode }
    expect(() => validateNativeChatToolInput('chat_audio_save_draft', { draft })).not.toThrow()
    expect(() => validateNativeChatToolInput('chat_audio_save_draft', { draft: { ...draft, speech: { ...mode, workflowId: 'hidden' } } })).toThrow('$.draft.speech.workflowId')
  })
  it('requires target Canvas revision and source identities when adopting a result', () => {
    const source = { kind: 'generation_artifact', workspaceItemId: 'chat', runId: 'run', artifactId: 'artifact' }
    expect(() => validateNativeChatToolInput('chat_result_to_canvas', { source, target: { kind: 'existing', workspaceItemId: 'canvas', expectedGraphRevision: 3 } })).not.toThrow()
    expect(() => validateNativeChatToolInput('chat_result_to_canvas', { source, target: { kind: 'existing', workspaceItemId: 'canvas' } })).toThrow('$.target.expectedGraphRevision')
  })
})

import { getVideoModelInputRules } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { ChatMediaWindowSession } from '../../../../shared/ipc/chatMediaWindow'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { videoEditorCopy } from '../../i18n/features/videoEditor'
import {
  createChatMediaWindowDraft,
  isEditableVideoModel,
  prepareChatVideoWindowDraft,
  videoWindowIssue,
  videoWindowIssues,
} from './ChatVideoEditorSession'

const editable: Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'video' }> = {
  modelConfigId: 'editable-model',
  mediaKind: 'video',
  display: { groupLabel: 'Original provider', modelLabel: 'Edit model' },
  readiness: 'ready',
  surfaces: { chat: 'ready', canvas: 'ready' },
  capabilities: {
    operations: { edit: 'ready', text_only: 'ready' },
    annotationEditing: true,
    outputFormats: ['mp4', 'mov'],
    inputRules: getVideoModelInputRules('doubao-seedance-2-5-260628'),
    supportedResolutions: ['720p', '1080p'],
    supportedRatios: ['adaptive', '16:9'],
    durationMin: 1,
    durationMax: 10,
    allowSmartDuration: false,
    supportsAudio: true,
    supportsWebSearch: false,
    supportsLastFrame: false,
    supportsOmniReference: false,
    supportsFirstFrame: false,
    supportsFirstLastFrame: false,
  },
}
const session: ChatMediaWindowSession = {
  sessionId: 'media-session',
  draftRevision: 0,
  workspaceItemId: 'chat-original',
  source: { kind: 'video_task', taskId: 'source-task' },
  primarySource: { kind: 'video_task', taskId: 'source-task' },
  kind: 'video',
  mediaUrl: 'hoodmagic-media://controlled-source',
  title: 'Original result',
  durationSeconds: 4,
  mode: 'edit',
  theme: 'dark',
  language: 'en',
  models: [editable],
  originalModelConfigId: editable.modelConfigId,
  availability: 'available',
}

describe('Chat native video editor session values', () => {
  it('binds the exact source and starts empty, retaining only the Main-admitted original model', () => {
    const draft = createChatMediaWindowDraft(session)
    expect(draft.kind).toBe('video')
    if (draft.kind !== 'video') throw Error('wrong kind')
    expect(draft.operationDraft).toMatchObject({
      source: session.primarySource,
      modelConfigId: editable.modelConfigId,
      prompt: '',
      duration: -1,
    })
    expect(videoWindowIssue(session, draft.operationDraft, [])).toMatchObject({
      code: 'prompt_required',
      field: 'prompt',
      severity: 'info',
      messageKey: 'promptRequired',
    })
  })

  it('does not infer edit from ordinary generation and never silently picks a different provider', () => {
    const ordinary = {
      ...editable,
      modelConfigId: 'generation-only',
      capabilities: { ...editable.capabilities, operations: { text_only: 'ready' as const } },
    }
    expect(isEditableVideoModel(ordinary)).toBe(false)
    const draft = createChatMediaWindowDraft({
      ...session,
      originalModelConfigId: ordinary.modelConfigId,
      models: [ordinary, editable],
    })
    expect(draft.kind === 'video' && draft.operationDraft.modelConfigId).toBe('')
  })

  it('deep-copies recovered drafts without sharing Canvas or another window arrays', () => {
    const created = createChatMediaWindowDraft(session)
    if (created.kind !== 'video') throw Error('wrong kind')
    const recovered = {
      ...created,
      operationDraft: { ...created.operationDraft, prompt: 'Saved changes', referenceAssetIds: ['reference'] },
    }
    const next = createChatMediaWindowDraft({ ...session, draft: recovered })
    if (next.kind !== 'video') throw Error('wrong kind')
    next.operationDraft.referenceAssetIds?.push('other')
    expect(recovered.operationDraft.referenceAssetIds).toEqual(['reference'])
    expect(next.operationDraft.prompt).toBe('Saved changes')
  })

  it('rejects a stale source instead of rebinding it to a currently selected video', () => {
    const draft = createChatMediaWindowDraft(session)
    if (draft.kind !== 'video') throw Error('wrong kind')
    expect(() =>
      prepareChatVideoWindowDraft(session, {
        ...draft.operationDraft,
        source: { kind: 'video_task', taskId: 'other' },
      }),
    ).toThrow('does not match')
  })

  it('applies explicit source-duration policy without changing the chosen model', () => {
    const draft = createChatMediaWindowDraft(session)
    if (draft.kind !== 'video') throw Error('wrong kind')
    const prepared = prepareChatVideoWindowDraft(session, {
      ...draft.operationDraft,
      duration: 8,
      prompt: 'Edit the sky',
    })
    expect(prepared.duration).toBe(-1)
    expect(prepared.modelConfigId).toBe(editable.modelConfigId)
    expect(videoWindowIssue(session, prepared, [])).toBeUndefined()
  })

  it('preserves unsupported saved parameters, annotation conflicts and missing-source feedback', () => {
    const draft = createChatMediaWindowDraft(session)
    if (draft.kind !== 'video') throw Error('wrong kind')
    const value = { ...draft.operationDraft, prompt: 'Edit' }
    expect(videoWindowIssue(session, { ...value, resolution: '4k' }, [])).toMatchObject({
      code: 'resolution_unsupported',
      field: 'resolution',
      severity: 'error',
    })
    expect(videoWindowIssue({ ...session, availability: 'missing' }, value, [])).toMatchObject({
      code: 'original_missing',
      field: 'source',
    })
    expect(videoWindowIssue({ ...session, availability: 'local_save_failed' }, value, [])).toMatchObject({
      code: 'local_save_failed',
      field: 'source',
    })
    expect(
      videoWindowIssue(
        { ...session, models: [{ ...editable, capabilities: { ...editable.capabilities, annotationEditing: false } }] },
        { ...value, annotationDocument: { id: 'annotation', version: 1, sourceRevision: 'revision' } },
        [],
      ),
    ).toMatchObject({ code: 'annotations_unsupported', field: 'annotations', severity: 'error' })
  })

  it('distinguishes an unchosen model from an unavailable saved model and an empty editing catalog', () => {
    const draft = createChatMediaWindowDraft(session)
    if (draft.kind !== 'video') throw Error('wrong kind')
    expect(videoWindowIssue(session, { ...draft.operationDraft, modelConfigId: '' }, [])).toMatchObject({
      code: 'model_required',
      field: 'model',
      severity: 'info',
    })
    expect(videoWindowIssue(session, { ...draft.operationDraft, modelConfigId: 'removed-model' }, [])).toMatchObject({
      code: 'model_unavailable',
      field: 'model',
      severity: 'error',
    })
    expect(
      videoWindowIssue({ ...session, models: [] }, { ...draft.operationDraft, modelConfigId: '' }, []),
    ).toMatchObject({
      code: 'no_editing_models',
      field: 'model',
      severity: 'info',
    })
  })

  it('returns all local conflicts without normalizing away the old values or annotation reference', () => {
    const draft = createChatMediaWindowDraft(session)
    if (draft.kind !== 'video') throw Error('wrong kind')
    const value = {
      ...draft.operationDraft,
      resolution: '4k' as const,
      outputFormat: 'mov' as const,
      annotationDocument: { id: 'saved-annotations', version: 4, sourceRevision: 'original-revision' },
      referenceAssetIds: ['missing-reference'],
      seed: 42,
      editRange: { startSeconds: 3, endSeconds: 2 },
    }
    const before = structuredClone(value)
    const issues = videoWindowIssues(
      {
        ...session,
        models: [
          {
            ...editable,
            capabilities: { ...editable.capabilities, annotationEditing: false, outputFormats: ['mp4'] },
          },
        ],
      },
      value,
      [],
    )
    expect(issues.map(({ code }) => code)).toEqual([
      'annotations_unsupported',
      'resolution_unsupported',
      'format_unsupported',
      'reference_unavailable',
      'edit_range_invalid',
      'seed_invalid',
      'prompt_required',
    ])
    expect(value).toEqual(before)
    for (const issue of issues) {
      expect(videoEditorCopy('en')[issue.messageKey]).toBeTruthy()
      expect(videoEditorCopy('zh')[issue.messageKey]).toBeTruthy()
    }
  })

  it('keeps model and prompt requirements separate, and only omits prompt for a draft-only check', () => {
    const draft = createChatMediaWindowDraft({ ...session, models: [] })
    if (draft.kind !== 'video') throw Error('wrong kind')
    expect(videoWindowIssues({ ...session, models: [] }, draft.operationDraft, []).map(({ field }) => field)).toEqual([
      'model',
      'prompt',
    ])
    expect(
      videoWindowIssues({ ...session, models: [] }, draft.operationDraft, [], false).map(({ field }) => field),
    ).toEqual(['model'])
  })

  it('keeps validation semantics independent of language while rendering fresh translations', () => {
    const draft = createChatMediaWindowDraft(session)
    if (draft.kind !== 'video') throw Error('wrong kind')
    const english = videoWindowIssues(session, draft.operationDraft, [])
    expect(videoWindowIssues({ ...session, language: 'zh' }, draft.operationDraft, [])).toEqual(english)
    const issue = english[0]
    if (!issue) throw Error('Missing prompt requirement')
    expect(videoEditorCopy('en')[issue.messageKey]).toBe('Describe the changes to the video.')
    expect(videoEditorCopy('zh')[issue.messageKey]).toBe('请输入希望修改的视频内容。')
  })
})

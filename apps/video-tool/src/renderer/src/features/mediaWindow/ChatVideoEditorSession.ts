import type { AssetItem } from '@hoodmagic/video-core'
import type { ChatMediaWindowDraft, ChatMediaWindowSession } from '../../../../shared/ipc/chatMediaWindow'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import type { SharedOperationDraft } from '../../components/generation/SharedOperationDraft'
import * as editor from './MediaWindowEditorModel'

export type {
  VideoWindowIssueField,
  VideoWindowIssue,
  VideoWindowModel,
  ImageWindowModel,
} from './MediaWindowEditorModel'

// A Chat-only adapter over pure controlled editor presentation/validation. No Canvas sessions or submit state.
const snapshot = (session: ChatMediaWindowSession): editor.MediaWindowEditorSnapshot => ({
  ...session,
  surface: 'chat',
})
export const isEditableVideoModel = (model: RendererGenerationRuntimeModelDto) =>
  editor.isEditableVideoModel(model, 'chat')
export const isEditableImageModel = (model: RendererGenerationRuntimeModelDto) =>
  editor.isEditableImageModel(model, 'chat')
export const mediaWindowPrimarySource = (session: ChatMediaWindowSession) =>
  editor.mediaWindowPrimarySource(snapshot(session))
export const createChatMediaWindowDraft = (session: ChatMediaWindowSession): ChatMediaWindowDraft =>
  editor.createMediaWindowEditorDraft(snapshot(session))
export const prepareChatVideoWindowDraft = (session: ChatMediaWindowSession, draft: SharedOperationDraft) =>
  editor.prepareMediaWindowVideoDraft(snapshot(session), draft)
export const videoWindowIssues = (
  session: ChatMediaWindowSession,
  draft: SharedOperationDraft,
  assets: readonly AssetItem[],
  requirePrompt = true,
) => editor.videoWindowIssues(snapshot(session), draft, assets, requirePrompt)
export const videoWindowIssue = (
  session: ChatMediaWindowSession,
  draft: SharedOperationDraft,
  assets: readonly AssetItem[],
  requirePrompt = true,
) => editor.videoWindowIssue(snapshot(session), draft, assets, requirePrompt)
export const imageWindowIssue = (
  session: ChatMediaWindowSession,
  draft: Extract<ChatMediaWindowDraft, { kind: 'image' }>,
) => editor.imageWindowIssue(snapshot(session), draft)

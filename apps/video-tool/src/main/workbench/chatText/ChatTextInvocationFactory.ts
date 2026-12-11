import { createHash } from 'node:crypto'
import { immutableJsonSnapshot, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type { ChatTextDraft } from '../../../shared/workbench/chatText'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { TextGenerationRuntime } from '../../features/generation/text/TextGenerationRuntime'

export const chatTextMessageId = (commandId: string) => `chat-text-${createHash('sha256').update(commandId).digest('hex').slice(0, 40)}`

/** Reuses the production text compiler and executor without manufacturing a Canvas document. */
export class ChatTextInvocationFactory {
  constructor(private readonly text: Pick<TextGenerationRuntime, 'prepareStandalone'>) {}
  async compile(input: { commandId: string; executionScopeId: string; draft: ChatTextDraft }): Promise<StartGenerationCommand> {
    const { draft, commandId, executionScopeId } = input
    if (!draft.modelConfigId) throw new WorkbenchInputError('chat_text_model_required', 'Choose an enabled text model.')
    const snapshots = await this.text.prepareStandalone({ modelConfigId: draft.modelConfigId, prompt: draft.text })
    const messageId = chatTextMessageId(commandId)
    return Object.freeze({ type: 'start_generation', commandId, workflowId: executionScopeId, nodeId: messageId,
      owner: { kind: 'chat' as const, workspaceItemId: draft.workspaceItemId, messageId }, mediaKind: 'text' as const,
      expectedNodeRevision: draft.revision, submittedBy: 'user' as const,
      inputSnapshot: immutableJsonSnapshot({ ...snapshots.inputSnapshot, version: 1, nativeChatText: true }),
      configurationSnapshot: immutableJsonSnapshot(snapshots.configurationSnapshot),
    })
  }
}

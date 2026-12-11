import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { WorkflowNode } from '@hoodmagic/video-core'
import type { JSX } from 'react'

import type { ComposerInput } from './canvasNodeComposerInputs'

export { CanvasTextDocumentActions } from './CanvasTextDocumentActions'
export { CanvasTextGenerationCandidate } from './CanvasTextGenerationCandidate'
export { composerInputsForNode, type ComposerInput } from './canvasNodeComposerInputs'

export const composerRunState = {
  activeRunStatuses: new Set(['queued', 'running', 'submitted']),
  isGeneratorNode: (node: WorkflowNode): node is Extract<WorkflowNode, { type: `${string}_generation` }> =>
    node.type.endsWith('_generation'),
  promptForNode: (node: Extract<WorkflowNode, { type: `${string}_generation` }>): string =>
    node.type === 'text_generation' ? (node.data.generationPrompt ?? node.data.prompt) : (node.data.prompt ?? ''),
  retryableRunStatuses: new Set(['cancelled', 'failed', 'interrupted']),
}

export const CanvasNodeComposerInputChips = ({
  inputs,
  language,
}: Readonly<{
  inputs: readonly ComposerInput[]
  language: InterfaceLanguage
}>): JSX.Element | null => {
  if (inputs.length === 0) return null
  return (
    <ul
      aria-label={language === 'zh' ? '\u5df2\u8fde\u63a5\u8f93\u5165' : 'Connected inputs'}
      className={'canvas-node-composer__inputs'}
    >
      {inputs.map((input, index) => (
        <li key={input.id} title={input.label}>
          <span>{input.kind}</span>
          <strong>{input.label}</strong>
          <small title={input.mode === 'pinned' ? 'Pinned' : 'Latest'}>{index + 1}</small>
        </li>
      ))}
    </ul>
  )
}

import { Pencil } from 'lucide-react'
import { type JSX, useState } from 'react'

import { getCopy } from '../../i18n'
import { canvasNodeDisplayLabel } from '../../workflow/canvasNodeDisplayLabel'
import { PromptMentionEditor } from './nodeParts'
import { useWorkflowNodeActions } from './workflowNodeActions'

type GenerationNodePromptControlProps = Readonly<{
  nodeId: string
  onChange: (prompt: string) => void
  prompt: string
}>

/**
 * Mirrors graph-compiler prompt precedence. An upstream Prompt remains
 * editable through shared prompt actions, while a generated-text result is
 * explicitly read-only rather than an editable copy of an immutable run.
 */
export const WorkflowNodePromptControl = ({
  nodeId,
  onChange,
  prompt,
}: GenerationNodePromptControlProps): JSX.Element => {
  const actions = useWorkflowNodeActions(nodeId)
  const [editingSource, setEditingSource] = useState(false)
  const copy = getCopy(actions.language)
  const t = copy.canvas
  const promptEdge = actions.workflow.edges.find(
    (edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'prompt',
  )
  const source = promptEdge ? actions.workflow.nodes.find((node) => node.id === promptEdge.sourceNodeId) : undefined
  const promptSource = source?.type === 'prompt' ? source : undefined
  const sourceText =
    source?.type === 'prompt'
      ? source.data.text
      : source?.type === 'text_generation'
        ? (source.data.documentText ?? source.data.output ?? '')
        : ''
  const localPromptInactive = source !== undefined
  const editSourceLabel = `${copy.common.edit} ${copy.inspector.source}`

  return (
    <section
      className="nodrag workflow-node-prompt-control"
      data-local-prompt-inactive={localPromptInactive ? 'true' : 'false'}
      data-prompt-source={source?.type ?? 'local'}
    >
      <label>
        <span>{copy.inspector.prompt}</span>
        <textarea
          aria-label={copy.inspector.prompt}
          disabled={actions.mutationsDisabled || localPromptInactive}
          onChange={(event) => onChange(event.currentTarget.value)}
          placeholder={t.promptPlaceholder}
          value={prompt}
        />
      </label>
      {source ? (
        <div className="workflow-node-prompt-control__source">
          <strong>{`${copy.inspector.source}: ${canvasNodeDisplayLabel(source, actions.language)}`}</strong>
          <output>{sourceText}</output>
          {promptSource ? (
            <button
              aria-expanded={editingSource}
              aria-label={editSourceLabel}
              className="workflow-node-prompt-control__edit-source"
              disabled={actions.mutationsDisabled}
              onClick={() => setEditingSource((current) => !current)}
              type="button"
            >
              <Pencil aria-hidden="true" size={13} />
              <span>{editSourceLabel}</span>
            </button>
          ) : source?.type === 'text_generation' ? (
            <button
              aria-label={editSourceLabel}
              className="workflow-node-prompt-control__edit-source"
              disabled={!actions.onOpenNodeDetails}
              onClick={() => actions.onOpenNodeDetails?.(source.id)}
              type="button"
            >
              <Pencil aria-hidden="true" size={13} />
              <span>{editSourceLabel}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      {promptSource && editingSource ? (
        <PromptMentionEditor
          ariaLabel={editSourceLabel}
          candidates={actions.getMentionCandidates(promptSource.id)}
          className="workflow-node-prompt-control__source-editor"
          disabled={actions.mutationsDisabled}
          hasDownstreamConsumers={actions.hasMentionConsumers(promptSource.id)}
          language={actions.language}
          onChange={(serializedText) => actions.onPromptChange(promptSource.id, serializedText)}
          onMentionSelect={(candidate, nextSerializedText) =>
            actions.onPromptMentionSelect(promptSource.id, candidate, nextSerializedText)
          }
          placeholder={t.promptPlaceholder}
          value={promptSource.data.text}
        />
      ) : null}
    </section>
  )
}

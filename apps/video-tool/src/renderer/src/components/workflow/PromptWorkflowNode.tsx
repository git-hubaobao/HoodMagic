import { PluginCard } from '../../features/canvas/plugins/CanvasPluginSurface'
import { WorkflowNodeName } from './WorkflowNodeName'
import type { WorkflowPromptNode } from '@hoodmagic/video-core'
import type { Node, NodeProps } from '@xyflow/react'
import { MessageSquareText } from 'lucide-react'
import { useRef, type JSX } from 'react'
import { useCanvasTemplateTextContext } from '../../features/templates/CanvasTemplateTextContext'
import { useTemplateTextTarget } from '../../features/templates/useTemplateTextTarget'
import { TemplateTextButton } from '../../features/templates/TemplateTextButton'
import { formatMessage, formatNumber, getCopy } from '../../i18n'
import { PromptMentionEditor } from './nodeParts'
import { UnifiedNodeHandles } from './WorkflowNodeMediaControls'
import { useWorkflowNodeActions } from './workflowNodeActions'

type PromptFlowNode = Node<WorkflowPromptNode['data'], 'prompt'>

export const PromptWorkflowNode = ({ id, data, selected }: NodeProps<PromptFlowNode>): JSX.Element => {
  const {
    language,
    workflow,
    mutationsDisabled,
    getMentionCandidates,
    hasMentionConsumers,
    onPromptChange,
    onPromptMentionSelect,
  } = useWorkflowNodeActions(id)
  const candidates = getMentionCandidates(id)
  const t = getCopy(language).canvas
  const nodeRef = useRef<HTMLElement>(null)
  const editorRef = { get current() { return nodeRef.current?.querySelector<HTMLDivElement>('.prompt-mention-editor-surface') ?? null } }
  const templates = useCanvasTemplateTextContext()
  const templateTarget = useTemplateTextTarget({ kind: 'canvas', workspaceItemId: workflow.projectId, workflowId: workflow.id, nodeId: id, field: 'text' }, data.text, (value) => onPromptChange(id, value), () => templates?.readWorkflow())

  if(data.plugin) return <PluginCard {...{id,data,selected,language}} />
  return (
    <article
      ref={nodeRef}
      aria-label={formatMessage(t.promptNodeAria, { name: data.label })}
      className="workflow-node workflow-node-prompt"
      data-canvas-node-interaction-region="content"
      data-selected={selected ? 'true' : 'false'}
    >
      <header className="workflow-node-header workflow-node-title">
        <MessageSquareText aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={data.label} />
      </header>
      <PromptMentionEditor
        ariaLabel={t.videoPrompt}
        candidates={candidates}
        className="workflow-prompt-input"
        disabled={mutationsDisabled}
        hasDownstreamConsumers={hasMentionConsumers(id)}
        language={language}
        onChange={(serializedText) => onPromptChange(id, serializedText)}
        onMentionSelect={(candidate, nextSerializedText) => onPromptMentionSelect(id, candidate, nextSerializedText)}
        placeholder={t.promptPlaceholder}
        value={data.text}
      />
      <footer className="workflow-node-footer">
        <TemplateTextButton target={templateTarget} label={`${data.label} · ${t.prompt}`} language={language} richEditorRef={editorRef} onOpen={templates?.open} disabled={mutationsDisabled} />
        <span>
          {formatNumber(data.text.length, language)} / {formatNumber(20_000, language)}
        </span>
      </footer>
      <UnifiedNodeHandles
        inputLabel={t.referenceInput}
        nodeId={id}
        outputClassName="workflow-handle-text"
        outputHandleLabel={t.prompt}
        outputLabel={t.textOutput}
      />
    </article>
  )
}

import { useWorkflowMaterialReplacement } from './useWorkflowMaterialReplacement'
import { Handle, Position } from '@xyflow/react'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { History, PanelTopOpen } from 'lucide-react'
import type { JSX, ReactNode } from 'react'

import { CANVAS_ASSET_DRAG_MIME } from '../../workflow/canvasCommandModel'
import { availableSuccessfulGenerationVersions } from './GenerationVersionsPanel'
import { useWorkflowNodeActions } from './workflowNodeActions'

/** Version identity and selection remain in Main; this only opens its projection. */
export const GenerationVersionControl = ({
  artifacts,
  mediaKind,
  nodeId,
  runs,
}: Readonly<{
  artifacts: readonly GenerationArtifact[]
  mediaKind: GenerationArtifact['mediaKind']
  nodeId: string
  runs: readonly GenerationRun[]
}>): JSX.Element | null => {
  const actions = useWorkflowNodeActions(nodeId)
  if (!actions.onOpenGenerationVersions) return null
  const count = availableSuccessfulGenerationVersions(runs, artifacts, mediaKind).length
  const legacyLabel =
    actions.language === 'zh'
      ? `生成版本，${count} 个可选版本`
      : `Generation versions, ${count} selectable ${count === 1 ? 'version' : 'versions'}`
  const label =
    actions.language === 'zh' ? `\u7248\u672c\u7ba1\u7406\uff0c${count}\u4e2a\u53ef\u9009\u7248\u672c` : legacyLabel
  return (
    <button
      aria-label={label}
      className="nodrag workflow-version-count"
      data-generation-versions-trigger
      disabled={actions.mutationsDisabled}
      onClick={(event) => {
        event.stopPropagation()
        actions.onOpenGenerationVersions?.(nodeId)
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title={label}
      type="button"
    >
      <History aria-hidden="true" size={13} />
      <span>{count}</span>
    </button>
  )
}

export const UnifiedNodeHandles = ({
  inputLabel,
  outputLabel,
  inputHandleLabel,
  outputHandleLabel,
  inputClassName,
  outputClassName,
  outputOnly = false,
}: {
  nodeId: string
  inputLabel: string
  outputLabel: string
  inputHandleLabel?: string
  outputHandleLabel?: string
  inputClassName?: string
  outputClassName?: string
  outputOnly?: boolean
}): JSX.Element => (
  <>
    {/* biome-ignore lint/correctness/useUniqueElementIds: React Flow handle IDs are stable port identifiers, not DOM-global IDs. */}
    {!outputOnly && <Handle
      aria-label={inputLabel}
      className={`workflow-handle workflow-handle-context-in${inputClassName ? ` ${inputClassName}` : ''}`}
      {...(inputHandleLabel ? { 'data-handle-label': inputHandleLabel } : {})}
      id="context-in"
      position={Position.Left}
      tabIndex={-1}
      type="target"
    />}
    {/* biome-ignore lint/correctness/useUniqueElementIds: React Flow handle IDs are stable port identifiers, not DOM-global IDs. */}
    <Handle
      aria-label={outputLabel}
      className={`workflow-handle workflow-handle-reference-out${outputClassName ? ` ${outputClassName}` : ''}`}
      {...(outputHandleLabel ? { 'data-handle-label': outputHandleLabel } : {})}
      id="reference-out"
      position={Position.Right}
      tabIndex={-1}
      type="source"
    />
  </>
)

export const UnifiedNodePreview = ({
  nodeId,
  mediaType,
  children,
  loading = false,
  variant = 'compact',
}: {
  nodeId: string
  mediaType: 'Image' | 'Video' | 'Audio'
  children: ReactNode
  loading?: boolean
  variant?: 'compact' | 'legacy'
}): JSX.Element => {
  const actions = useWorkflowNodeActions(nodeId)
  const canReplaceMaterial = useWorkflowMaterialReplacement(nodeId)
  const disabled = actions.mutationsDisabled || (actions.uploadingAssetNodeIds?.has(nodeId) ?? false) || !canReplaceMaterial
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: This is a drag-and-drop enhancement; upload controls remain keyboard accessible.
    <div
      className={`workflow-generator-preview workflow-unified-preview workflow-unified-preview-${mediaType.toLowerCase()}${
        variant === 'legacy' ? ' workflow-generator-preview--legacy' : ''
      }`}
      data-preview-state={loading ? 'loading' : undefined}
      onDragOver={(event) => {
        if (disabled) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(event) => {
        if (disabled) return
        event.preventDefault()
        event.stopPropagation()
        const assetId = event.dataTransfer.getData(CANVAS_ASSET_DRAG_MIME)
        if (assetId) {
          actions.onBindAsset?.(nodeId, assetId)
          return
        }
        const files = Array.from(event.dataTransfer.files)
        if (files.length > 0) actions.onUploadAssetFiles?.(nodeId, mediaType, files, 'local')
      }}
    >
      {children}
    </div>
  )
}

type WorkflowNodePortLegendProps = Readonly<{
  inputs: readonly string[]
  output: string
}>

export const WorkflowNodePortLegend = ({ inputs, output }: WorkflowNodePortLegendProps): JSX.Element => (
  <div aria-hidden="true" className="workflow-node-port-legend" data-input-port-count={inputs.length}>
    <div className="workflow-node-port-legend__inputs">
      {inputs.map((label, index) => (
        <span className="workflow-node-port-legend__entry" key={label}>
          <span className="workflow-node-port-legend__port">
            <i />
            <span className="workflow-node-port-legend__label">{label}</span>
          </span>
          {index < inputs.length - 1 ? <span className="workflow-node-port-legend__separator"> / </span> : null}
        </span>
      ))}
    </div>
    <span className="workflow-node-port-legend__port workflow-node-port-legend__port--output">
      <span className="workflow-node-port-legend__label">{output}</span>
      <i />
    </span>
  </div>
)

export const WorkflowNodeDetailsButton = ({ nodeId }: Readonly<{ nodeId: string }>): JSX.Element | null => {
  const actions = useWorkflowNodeActions(nodeId)
  if (!actions.onOpenNodeDetails) return null
  const label = actions.language === 'zh' ? '\u67e5\u770b\u7ed3\u679c\u4e0e\u8be6\u60c5' : 'Open results and details'
  return (
    <button
      aria-label={label}
      className="nodrag workflow-node-details-button"
      onClick={(event) => {
        event.stopPropagation()
        actions.onOpenNodeDetails?.(nodeId)
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title={label}
      type="button"
    >
      <PanelTopOpen aria-hidden="true" size={14} />
    </button>
  )
}

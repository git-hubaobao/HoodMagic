import { getReferenceMediaLimit, type WorkflowNode } from '@hoodmagic/video-core'
import { ArrowDown, ArrowUp, Lock, Plus, Unlink2 } from 'lucide-react'
import type { JSX } from 'react'
import {
  assetTypeLabel,
  canvasNodeDisplayLabel,
  formatMessage,
  formatNumber,
  getCopy,
  workflowRunStatusLabel,
} from '../../i18n'
import { getPromptDisplayText, getPromptMentionCandidates } from '../../workflow/promptMentionModel'
import type { CanvasInspectorSectionProps } from './canvasInspectorTypes'
import { canvasInputBindingDefinitions } from './canvasInputBindingDefinitions'

export const InputBindingsPanel = ({
  language,
  workflow,
  node,
  textGenerationViews,
  allRuns,
  disabled,
  bindingActions,
  actionInvoker,
}: CanvasInspectorSectionProps): JSX.Element => {
  const copy = getCopy(language)
  const nodeName = (candidate: WorkflowNode | undefined): string =>
    candidate ? canvasNodeDisplayLabel(candidate, language) : '—'
  const bindings = workflow.edges
    .filter((edge) => edge.targetNodeId === node.id)
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
  const promptEdge = bindings.find((edge) => edge.targetHandle === 'prompt')
  const promptNode = workflow.nodes.find((candidate) => candidate.id === promptEdge?.sourceNodeId)
  const promptText = (() => {
    if (!promptNode) return copy.inspector.noPrompt
    if (promptNode.type === 'prompt' && promptNode.data.text.trim()) {
      return getPromptDisplayText(promptNode.data.text, getPromptMentionCandidates(workflow, promptNode.id), language)
    }
    const activeText = textGenerationViews.get(promptNode.id)?.activeText?.trim()
    if (promptNode.type === 'text_generation' && activeText) {
      return activeText
    }
    // A connected source may not have emitted text yet. Keep the connection
    // visible instead of incorrectly reporting that no Prompt is connected.
    return `${copy.inspector.source}: ${nodeName(promptNode)}`
  })()
  const referenceDefinitions =
    node.type === 'image_generation'
      ? canvasInputBindingDefinitions.slice(0, 1)
      : node.type === 'video_generation'
        ? canvasInputBindingDefinitions
        : []

  return (
    <section className="workflow-inspector-section">
      <h3>{copy.inspector.inputBindings}</h3>
      {promptEdge ? (
        <div className="workflow-resolved-prompt" data-prompt-source={promptNode?.type ?? 'missing'}>
          <strong>{copy.inspector.prompt}</strong>
          <p>{promptText}</p>
        </div>
      ) : null}
      {referenceDefinitions.length > 0 ? (
        <div className="workflow-reference-groups">
          {referenceDefinitions.map((definition) => {
            const references = bindings.filter((edge) => edge.targetHandle === definition.targetHandle)
            const referenceLimit = getReferenceMediaLimit(definition.mediaType)
            const atLimit = references.length >= referenceLimit
            const mediaLabel = assetTypeLabel(definition.mediaType, language)
            const heading =
              definition.mediaType === 'Image'
                ? copy.inspector.referenceImages
                : definition.mediaType === 'Video'
                  ? copy.inspector.referenceVideos
                  : copy.inspector.referenceAudios
            const emptyLabel =
              definition.mediaType === 'Image'
                ? copy.inspector.noReferenceImages
                : definition.mediaType === 'Video'
                  ? copy.inspector.noReferenceVideos
                  : copy.inspector.noReferenceAudios
            return (
              <section
                className="workflow-reference-group"
                data-at-limit={atLimit ? 'true' : 'false'}
                data-target-handle={definition.targetHandle}
                key={definition.targetHandle}
              >
                <div className="workflow-reference-heading">
                  <h4>{heading}</h4>
                  <output
                    aria-label={
                      atLimit ? formatMessage(copy.inspector.referenceLimitReached, { type: mediaLabel }) : undefined
                    }
                  >
                    {formatMessage(copy.inspector.referenceCounter, {
                      type: mediaLabel,
                      count: formatNumber(references.length, language),
                      limit: formatNumber(referenceLimit, language),
                    })}
                  </output>
                  <button
                    aria-label={formatMessage(copy.canvas.referencePickerTitle, {
                      type: mediaLabel,
                    })}
                    className="workflow-reference-add"
                    disabled={disabled || atLimit || !bindingActions}
                    onClick={(event) => {
                      if (!bindingActions) return
                      void actionInvoker.invoke(`reference:add:${definition.targetHandle}`, () =>
                        bindingActions.addReference(
                          node.id,
                          definition.targetHandle,
                          definition.mediaType,
                          event.currentTarget,
                        ),
                      )
                    }}
                    type="button"
                  >
                    <Plus aria-hidden="true" size={12} />
                    {copy.common.add}
                  </button>
                </div>
                {references.length === 0 ? (
                  <p className="workflow-empty-copy">{emptyLabel}</p>
                ) : (
                  <ol className="workflow-reference-order">
                    {references.map((edge, index) => {
                      const referenceNode = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
                      const generated =
                        (definition.mediaType === 'Video' && referenceNode?.type === 'video_generation') ||
                        (definition.mediaType === 'Image' && referenceNode?.type === 'image_generation')
                      const selectedRunId =
                        referenceNode?.type === 'video_generation' || referenceNode?.type === 'image_generation'
                          ? (referenceNode.data.selection?.runId ?? referenceNode.data.selectedRunId)
                          : undefined
                      const generatedRun = selectedRunId
                        ? allRuns.find((run) => run.nodeId === referenceNode?.id && run.id === selectedRunId)
                        : undefined
                      const generatedAvailable =
                        referenceNode?.type === 'image_generation'
                          ? generatedRun?.mediaKind === 'image' &&
                            generatedRun.status === 'succeeded' &&
                            Boolean(generatedRun.output?.artifacts.length)
                          : generatedRun?.mediaKind !== 'image' &&
                            generatedRun?.status === 'succeeded' &&
                            generatedRun.output?.availability === 'available' &&
                            Boolean(generatedRun.output.localFileUrl ?? generatedRun.output.videoUrl)
                      const selectedArtifactId =
                        referenceNode?.type === 'video_generation'
                          ? (referenceNode.data.selection?.artifactId ??
                            (selectedRunId ? `video:${selectedRunId}` : undefined))
                          : referenceNode?.type === 'image_generation'
                            ? (referenceNode.data.selection?.artifactId ??
                              (generatedRun?.mediaKind === 'image'
                                ? generatedRun.output?.artifacts.find(
                                    (artifact) =>
                                      artifact.source.outputId === referenceNode.data.selectedOutputId ||
                                      artifact.source.artifactId === referenceNode.data.selectedOutputId,
                                  )?.source.artifactId
                                : undefined))
                            : undefined
                      const name = nodeName(referenceNode)
                      const reorderKey = `reference:reorder:${edge.id}`
                      const disconnectKey = `reference:disconnect:${edge.id}`
                      const bindingKey = `reference:binding:${edge.id}`
                      return (
                        <li
                          data-generated-available={generated ? String(generatedAvailable) : undefined}
                          data-media-type={definition.mediaType}
                          key={edge.id}
                        >
                          <span className="workflow-reference-copy">
                            <strong>{generated ? copy.inspector.generatedVideo : mediaLabel}</strong>
                            <span>{name}</span>
                            {generated ? <small>{workflowRunStatusLabel(generatedRun?.status, language)}</small> : null}
                            <small>
                              {formatMessage(copy.inspector.referenceOrder, {
                                type: mediaLabel,
                                count: formatNumber(index + 1, language),
                              })}
                            </small>
                            {edge.binding?.mode === 'pinned' ? (
                              <small className="workflow-binding-lock">
                                <Lock aria-hidden="true" size={11} />
                                {copy.inspector.pinnedBinding}
                              </small>
                            ) : null}
                          </span>
                          <button
                            aria-label={`${copy.inspector.moveReferenceUp}: ${name}`}
                            disabled={disabled || index === 0 || !bindingActions || actionInvoker.isPending(reorderKey)}
                            onClick={() => {
                              if (!bindingActions) return
                              void actionInvoker.invoke(reorderKey, () =>
                                bindingActions.reorderReference(node.id, definition.targetHandle, index, index - 1),
                              )
                            }}
                            type="button"
                          >
                            <ArrowUp aria-hidden="true" size={13} />
                          </button>
                          <button
                            aria-label={`${copy.inspector.moveReferenceDown}: ${name}`}
                            disabled={
                              disabled ||
                              index === references.length - 1 ||
                              !bindingActions ||
                              actionInvoker.isPending(reorderKey)
                            }
                            onClick={() => {
                              if (!bindingActions) return
                              void actionInvoker.invoke(reorderKey, () =>
                                bindingActions.reorderReference(node.id, definition.targetHandle, index, index + 1),
                              )
                            }}
                            type="button"
                          >
                            <ArrowDown aria-hidden="true" size={13} />
                          </button>
                          <button
                            aria-label={`${edge.binding?.mode === 'pinned' ? copy.inspector.followActiveBinding : copy.inspector.pinVersion}: ${name}`}
                            disabled={
                              disabled ||
                              !generated ||
                              !bindingActions?.setEdgeBinding ||
                              actionInvoker.isPending(bindingKey) ||
                              (edge.binding?.mode !== 'pinned' &&
                                (!generatedAvailable || !selectedRunId || !selectedArtifactId))
                            }
                            onClick={() => {
                              const setEdgeBinding = bindingActions?.setEdgeBinding
                              if (!setEdgeBinding) return
                              if (edge.binding?.mode === 'pinned') {
                                void actionInvoker.invoke(bindingKey, () =>
                                  setEdgeBinding(edge.id, { mode: 'follow_active' }),
                                )
                                return
                              }
                              if (!selectedRunId || !selectedArtifactId) return
                              void actionInvoker.invoke(bindingKey, () =>
                                setEdgeBinding(edge.id, {
                                  mode: 'pinned',
                                  runId: selectedRunId,
                                  artifactId: selectedArtifactId,
                                }),
                              )
                            }}
                            title={
                              edge.binding?.mode === 'pinned'
                                ? copy.inspector.followActiveBinding
                                : copy.inspector.pinVersion
                            }
                            type="button"
                          >
                            <Lock aria-hidden="true" size={13} />
                          </button>
                          <button
                            aria-label={`${copy.inspector.removeReference}: ${name}`}
                            disabled={disabled || !bindingActions || actionInvoker.isPending(disconnectKey)}
                            onClick={() => {
                              if (!bindingActions) return
                              void actionInvoker.invoke(disconnectKey, () =>
                                bindingActions.disconnectReference(edge.id),
                              )
                            }}
                            title={copy.inspector.removeReference}
                            type="button"
                          >
                            <Unlink2 aria-hidden="true" size={13} />
                          </button>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </section>
            )
          })}
        </div>
      ) : bindings.length === 0 ? (
        <p>{copy.inspector.noBindings}</p>
      ) : (
        <ol className="workflow-version-list">
          {bindings.map((edge) => (
            <li key={edge.id}>
              <strong>{nodeName(workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId))}</strong>
              <small>{`${edge.sourceHandle} → ${edge.targetHandle}`}</small>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

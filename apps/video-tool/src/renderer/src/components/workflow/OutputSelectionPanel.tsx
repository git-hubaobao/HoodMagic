import type { WorkflowImageNodeRun, WorkflowNodeRun } from '@hoodmagic/video-core'
import { Download, ExternalLink, FolderOpen } from 'lucide-react'
import type { JSX } from 'react'
import { formatDateTime, getCopy } from '../../i18n'
import type { CanvasInspectorSectionProps } from './canvasInspectorTypes'

const hasSelectableOutput = (run: WorkflowNodeRun): boolean => {
  if (run.status !== 'succeeded' || !run.output) return false
  if (run.mediaKind === 'image') return run.output.artifacts.length > 0
  return run.output.availability === 'available' && Boolean(run.output.localFileUrl ?? run.output.videoUrl)
}

export const OutputSelectionPanel = ({
  language,
  node,
  runs,
  disabled,
  actions,
  actionInvoker,
}: CanvasInspectorSectionProps): JSX.Element | null => {
  if (node.type !== 'image_generation' && node.type !== 'video_generation') return null
  const copy = getCopy(language).inspector
  const successful = runs.filter(hasSelectableOutput)
  const selection = node.data.selection
  const activeRunId = selection?.runId ?? node.data.selectedRunId
  return (
    <section className="workflow-inspector-section">
      <h3>{copy.outputSelection}</h3>
      {selection ? (
        <div
          className="workflow-selection-state"
          data-availability={selection.availability}
          data-policy={selection.policy}
        >
          <strong>{selection.policy === 'pinned' ? copy.selectionPinned : copy.selectionAutomatic}</strong>
          {selection.hasNewerVersion ? <p>{copy.selectionNewerVersion}</p> : null}
          {selection.availability === 'missing' ? <p role="alert">{copy.selectionMissing}</p> : null}
        </div>
      ) : null}
      {node.data.stale ? <p className="workflow-stale-notice">{copy.downstreamStale}</p> : null}
      {successful.length === 0 ? (
        <p>{copy.noSelectableOutput}</p>
      ) : (
        <ol className="workflow-version-list">
          {successful.flatMap((run) => {
            if (run.mediaKind === 'image') {
              return (
                (run as WorkflowImageNodeRun).output?.artifacts.map((output) => {
                  const selected =
                    activeRunId === run.id &&
                    (node.data.selection?.artifactId === output.source.artifactId ||
                      (node.type === 'image_generation' && node.data.selectedOutputId === output.source.outputId))
                  const selectKey = `select:${run.id}:${output.source.outputId}`
                  const downloadKey = `download:${output.source.artifactId}`
                  const revealKey = `reveal:${output.source.artifactId}`
                  const resultKey = `result:${run.id}:${output.source.outputId}`
                  return (
                    <li data-selected={selected ? 'true' : 'false'} key={`${run.id}:${output.source.outputId}`}>
                      <button
                        aria-busy={actionInvoker.isPending(selectKey)}
                        aria-pressed={selected}
                        disabled={disabled || selected || actionInvoker.isPending(selectKey)}
                        onClick={() =>
                          void actionInvoker.invoke(selectKey, () =>
                            actions.selectOutput({
                              nodeId: node.id,
                              runId: run.id,
                              outputId: output.source.outputId,
                            }),
                          )
                        }
                        type="button"
                      >
                        <span className="selection-label">{`${copy.output} ${output.outputIndex + 1}`}</span>
                      </button>
                      <button
                        aria-busy={actionInvoker.isPending(downloadKey)}
                        disabled={disabled || actionInvoker.isPending(downloadKey)}
                        onClick={() =>
                          void actionInvoker.invoke(downloadKey, () =>
                            actions.downloadArtifact(output.source.artifactId),
                          )
                        }
                        type="button"
                      >
                        <Download aria-hidden="true" size={13} />
                        {copy.download}
                      </button>
                      <button
                        aria-busy={actionInvoker.isPending(revealKey)}
                        disabled={disabled || actionInvoker.isPending(revealKey)}
                        onClick={() =>
                          void actionInvoker.invoke(revealKey, () => actions.revealArtifact(output.source.artifactId))
                        }
                        type="button"
                      >
                        <FolderOpen aria-hidden="true" size={13} />
                        {copy.reveal}
                      </button>
                      <button
                        aria-busy={actionInvoker.isPending(resultKey)}
                        disabled={disabled || actionInvoker.isPending(resultKey)}
                        onClick={() =>
                          void actionInvoker.invoke(resultKey, () =>
                            actions.createResultNode({
                              nodeId: node.id,
                              runId: run.id,
                              outputId: output.source.outputId,
                            }),
                          )
                        }
                        type="button"
                      >
                        <ExternalLink aria-hidden="true" size={13} />
                        {copy.pinVersion}
                      </button>
                    </li>
                  )
                }) ?? []
              )
            }
            const selected = activeRunId === run.id
            const selectKey = `select:${run.id}`
            return [
              <li data-selected={selected ? 'true' : 'false'} key={run.id}>
                <button
                  aria-busy={actionInvoker.isPending(selectKey)}
                  aria-pressed={selected}
                  disabled={disabled || selected || actionInvoker.isPending(selectKey)}
                  onClick={() =>
                    void actionInvoker.invoke(selectKey, () => actions.selectOutput({ nodeId: node.id, runId: run.id }))
                  }
                  type="button"
                >
                  <span className="selection-label">{formatDateTime(run.createdAt, language)}</span>
                </button>
              </li>,
            ]
          })}
        </ol>
      )}
    </section>
  )
}

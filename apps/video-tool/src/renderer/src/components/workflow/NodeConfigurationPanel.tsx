import type { WorkflowNode } from '@hoodmagic/video-core'
import type { JSX } from 'react'
import { formatMessage, getCopy } from '../../i18n'
import { inferImageParameterSelection } from '../../image/imageGenerationParameters'
import { canvasNodeDisplayLabel } from '../../workflow/canvasNodeDisplayLabel'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'

type NodeConfigurationPanelProps = Readonly<{
  language: CanvasInspectorLanguage
  node: WorkflowNode
}>

type ConfigurationEntry = Readonly<[label: string, value: string | number | boolean]>

const nodeLabel = (node: WorkflowNode, language: CanvasInspectorLanguage): string =>
  canvasNodeDisplayLabel(node, language)

const configuredValue = <T extends string | number | boolean>(
  value: T | null | undefined,
  unavailable: string,
): T | string => (value === undefined || value === null || value === '' ? unavailable : value)

const configurationEntries = (node: WorkflowNode, language: CanvasInspectorLanguage): readonly ConfigurationEntry[] => {
  const { canvas, common, inspector } = getCopy(language)
  switch (node.type) {
    case 'text_generation':
      return [
        [inspector.prompt, configuredValue(node.data.prompt, common.unavailable)],
        [inspector.provider, configuredValue(node.data.providerId, common.unavailable)],
        [inspector.model, configuredValue(node.data.model, common.unavailable)],
        [canvas.temperatureLabel, configuredValue(node.data.temperature, common.unavailable)],
        [canvas.maxTokensLabel, configuredValue(node.data.maxTokens, common.unavailable)],
      ]
    case 'video_generation':
      return [
        [inspector.prompt, configuredValue(node.data.prompt, common.unavailable)],
        [inspector.provider, configuredValue(node.data.provider, common.unavailable)],
        [canvas.modelConfigurationLabel, configuredValue(node.data.modelConfigId, common.unavailable)],
        [inspector.model, configuredValue(node.data.model, common.unavailable)],
        [inspector.resolution, node.data.resolution],
        [inspector.ratio, node.data.ratio],
        [inspector.duration, node.data.duration],
        [inspector.audio, node.data.generateAudio],
        [inspector.webSearch, node.data.enableWebSearch],
        [inspector.watermark, node.data.watermark],
        [inspector.lastFrame, node.data.returnLastFrame],
        [canvas.generationModeLabel, configuredValue(node.data.generationMode, common.unavailable)],
        [canvas.functionModeLabel, configuredValue(node.data.functionMode, common.unavailable)],
      ]
    case 'image_generation':
      return [
        [inspector.prompt, configuredValue(node.data.prompt, common.unavailable)],
        [canvas.providerProfileLabel, configuredValue(node.data.providerProfileId, common.unavailable)],
        [canvas.modelConfigurationLabel, configuredValue(node.data.modelConfigId, common.unavailable)],
        [
          canvas.sizeLabel,
          [
            (node.data.aspectRatio ?? inferImageParameterSelection(node.data.size).ratio) === 'smart'
              ? canvas.adaptiveLabel
              : (node.data.aspectRatio ?? inferImageParameterSelection(node.data.size).ratio),
            node.data.resolutionTier?.toUpperCase(),
          ]
            .filter(Boolean)
            .join(' · '),
        ],
        [canvas.qualityLabel, node.data.quality],
        [canvas.formatLabel, node.data.outputFormat],
        [canvas.countLabel, node.data.count],
        [canvas.functionModeLabel, configuredValue(node.data.functionMode, common.unavailable)],
      ]
    case 'audio_generation':
      return [
        [inspector.prompt, configuredValue(node.data.prompt, common.unavailable)],
        [inspector.provider, configuredValue(node.data.providerId, common.unavailable)],
        [inspector.model, configuredValue(node.data.model, common.unavailable)],
        ...(node.data.parameterState
          ? [
              [
                canvas.audioSettings,
                `${node.data.parameterState.schemaId} (${Object.keys(node.data.parameterState.values).length})`,
              ] as ConfigurationEntry,
            ]
          : [
              [canvas.voiceLabel, configuredValue(node.data.voice, common.unavailable)] as ConfigurationEntry,
              [canvas.formatLabel, configuredValue(node.data.responseFormat, common.unavailable)] as ConfigurationEntry,
              [canvas.speedLabel, configuredValue(node.data.speed, common.unavailable)] as ConfigurationEntry,
            ]),
      ]
    case 'prompt':
      return [[inspector.prompt, configuredValue(node.data.text, common.unavailable)]]
    default:
      return []
  }
}

const mediaPreview = (node: WorkflowNode, language: CanvasInspectorLanguage): JSX.Element | null => {
  const copy = getCopy(language)
  if (node.type === 'image_asset') {
    const source = node.data.previewUrl ?? node.data.publicUrl
    return source ? (
      <img
        alt={formatMessage(copy.inspector.mediaAccessibleName, {
          type: copy.inspector.imageAsset,
          name: node.data.name,
        })}
        className="workflow-result-media"
        src={source}
      />
    ) : (
      <p>{copy.canvas.mediaUnavailable}</p>
    )
  }
  if (node.type === 'video_asset' || node.type === 'audio_asset') {
    const source = node.data.publicUrl
    if (!source) return <p>{copy.canvas.mediaUnavailable}</p>
    const label = node.type === 'video_asset' ? copy.inspector.videoAsset : copy.inspector.audioAsset
    return node.type === 'video_asset' ? (
      // User-provided reference media has no separate captions resource to attach.
      // biome-ignore lint/a11y/useMediaCaption: See comment above.
      <video
        aria-label={formatMessage(copy.inspector.mediaAccessibleName, {
          type: label,
          name: node.data.name,
        })}
        controls
        preload="metadata"
        src={source}
      />
    ) : (
      // User-provided reference media has no separate captions resource to attach.
      // biome-ignore lint/a11y/useMediaCaption: See comment above.
      <audio
        aria-label={formatMessage(copy.inspector.mediaAccessibleName, {
          type: label,
          name: node.data.name,
        })}
        controls
        preload="metadata"
        src={source}
      />
    )
  }
  if (node.type === 'video_result') {
    const source = node.data.snapshot.localFileUrl ?? node.data.snapshot.videoUrl
    return source ? (
      // Generated result media has no separate captions resource to attach.
      // biome-ignore lint/a11y/useMediaCaption: See comment above.
      <video
        aria-label={formatMessage(copy.inspector.mediaAccessibleName, {
          type: copy.inspector.videoResult,
          name: node.data.name,
        })}
        className="workflow-result-media"
        controls
        preload="metadata"
        src={source}
      />
    ) : (
      <p>{copy.canvas.mediaUnavailable}</p>
    )
  }
  if (node.type === 'image_result') {
    return 'snapshot' in node.data && node.data.snapshot.fileUrl ? (
      <img
        alt={formatMessage(copy.inspector.mediaAccessibleName, {
          type: copy.inspector.imageResult,
          name: node.data.name,
        })}
        className="workflow-result-media"
        src={node.data.snapshot.fileUrl}
      />
    ) : (
      <p>{copy.canvas.mediaUnavailable}</p>
    )
  }
  return null
}

export const NodeConfigurationPanel = ({ language, node }: NodeConfigurationPanelProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const entries = configurationEntries(node, language)
  return (
    <section className="workflow-inspector-section">
      <h3>{copy.configuration}</h3>
      <p>{nodeLabel(node, language)}</p>
      {mediaPreview(node, language)}
      {entries.length > 0 ? (
        <dl className="workflow-inspector-diagnostics">
          {entries.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{String(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  )
}

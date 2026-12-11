import { captureCanvasVoiceSources } from '../settings/captureVoiceCloneSources'
import { getVideoToolApi } from '../../api'
import { type ReactNode, useRef } from 'react'
import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { useCanvasTemplateTextContext } from '../../features/templates/CanvasTemplateTextContext'
import { TemplateTextButton } from '../../features/templates/TemplateTextButton'
import { useTemplateTextTarget } from '../../features/templates/useTemplateTextTarget'
import { useWorkflowNodeActions } from './workflowNodeActions'
import type { AudioWorkflowNodeActions } from './audioWorkflowNodeActionsStoreTypes'
import { AudioCreationContent, AudioGenerationControlsContent, audioModeChangePatch } from './AudioGenerationContentControls'
export { audioModelSwitchPatch } from './AudioGenerationContentControls'
export type AudioConfigurationActions = Pick<AudioWorkflowNodeActions, 'modelOptions' | 'onUpdate'>
export const audioModeSwitchPatch = (node: WorkflowAudioGenerationNode, ...args: Parameters<typeof audioModeChangePatch> extends [unknown, ...infer T] ? T : never) => audioModeChangePatch(node.data, ...args)

export function AudioGenerationComposerControls({ actions, node, ...props }: {
  advancedContent?: ReactNode; actions: AudioConfigurationActions; disabled: boolean; inlineEndControl?: ReactNode; node: WorkflowAudioGenerationNode
}) {
  const context = useWorkflowNodeActions(node.id)
  return <AudioGenerationControlsContent {...props} data={node.data} language={context.language}
    contextKey={`${context.workflow.projectId}:${context.workflow.id}:${node.id}`}
    actions={{ modelOptions: actions.modelOptions, onChange: patch => actions.onUpdate(node.id, patch) }}
    readVoiceSources={async () => { const api = getVideoToolApi(); return api ? captureCanvasVoiceSources(api, context.workflow, node) : [] }} />
}

export function AudioCreationContentEditor({ actions, node, renderContent, ...props }: {
  actions: AudioConfigurationActions; description?: ReactNode; disabled: boolean; node: WorkflowAudioGenerationNode; section?: 'all' | 'methods' | 'lyrics'
  renderContent?: ((content: ReactNode, lyricsTemplate: ReactNode) => ReactNode) | undefined
}) {
  const context = useWorkflowNodeActions(node.id)
  const templates = useCanvasTemplateTextContext()
  const lyricsRef = useRef<HTMLTextAreaElement>(null)
  const content = node.data.audioContent ?? { lyrics: '', instrumental: false, musicInputMode: 'description' as const }
  const target = useTemplateTextTarget({ kind: 'canvas', workspaceItemId: context.workflow.projectId, workflowId: context.workflow.id,
    nodeId: node.id, field: 'audio:music:lyrics' }, content.lyrics,
    lyrics => actions.onUpdate(node.id, { audioContent: { ...content, lyrics } }), () => templates?.readWorkflow())
  const lyricsTemplate = <TemplateTextButton variant="canvas" target={target} label={context.language === 'zh' ? '歌词' : 'Lyrics'} language={context.language}
    inputRef={lyricsRef} onOpen={templates?.open} disabled={props.disabled} displayText={context.language === 'zh' ? '歌词模板' : 'Lyrics templates'} />
  const lyricsVisible = node.data.audioIntent === 'music' && !content.instrumental && content.musicInputMode === 'lyrics' &&
    (actions.modelOptions.find(option => option.id === node.data.modelConfigId)?.musicInputModes ?? ['description', 'lyrics']).includes('lyrics')
  const editor = <AudioCreationContent {...props} lyricsRef={lyricsRef} data={node.data} language={context.language}
    actions={{ modelOptions: actions.modelOptions, onChange: patch => actions.onUpdate(node.id, patch) }}
    lyricsExtras={renderContent ? null : lyricsTemplate} />
  return renderContent ? renderContent(editor, lyricsVisible ? lyricsTemplate : null) : editor
}

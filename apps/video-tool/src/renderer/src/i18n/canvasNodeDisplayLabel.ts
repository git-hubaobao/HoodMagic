import type { InterfaceLanguage } from '@hoodmagic/storage'

import { getCopy } from './catalog'

type CanvasGenerationNodeType = 'audio_generation' | 'image_generation' | 'text_generation' | 'video_generation'

export type CanvasNodeDisplayLabelInput = Readonly<{
  id?: string | undefined
  type: string
  data: Readonly<{
    label?: unknown
    labelMode?: unknown
    name?: unknown
  }>
}>

const isGenerationNodeType = (type: string): type is CanvasGenerationNodeType =>
  type === 'text_generation' ||
  type === 'image_generation' ||
  type === 'video_generation' ||
  type === 'audio_generation'

const persistedNodeLabel = (node: CanvasNodeDisplayLabelInput): string => {
  if (typeof node.data.label === 'string' && node.data.label.trim()) return node.data.label
  if (typeof node.data.name === 'string' && node.data.name.trim()) return node.data.name
  return node.id ?? ''
}

export const canvasNodeDisplayLabel = (node: CanvasNodeDisplayLabelInput, language: InterfaceLanguage): string => {
  if (node.data.labelMode !== 'default' || !isGenerationNodeType(node.type)) return persistedNodeLabel(node)

  const canvas = getCopy(language).canvas
  switch (node.type) {
    case 'text_generation':
      return canvas.defaultTextNodeLabel
    case 'image_generation':
      return canvas.defaultImageNodeLabel
    case 'video_generation':
      return canvas.defaultVideoNodeLabel
    case 'audio_generation':
      return canvas.defaultAudioNodeLabel
  }
}

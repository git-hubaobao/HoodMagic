import { AudioLines, Image as ImageIcon, Video as VideoIcon } from 'lucide-react'
import type { CSSProperties } from 'react'

import { getCopy } from '../../i18n'
import type { VideoPromptMaterialMentionCandidate } from './videoPromptMaterialMentionModel'

export const materialLabel = (
  kind: VideoPromptMaterialMentionCandidate['mediaKind'],
  ordinal: number,
  language: 'zh' | 'en',
): string =>
  language === 'zh'
    ? `@${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}${ordinal}`
    : `@${kind} ${ordinal}`

export const materialIcon = (kind: VideoPromptMaterialMentionCandidate['mediaKind'], size: number) =>
  kind === 'image' ? (
    <ImageIcon size={size} />
  ) : kind === 'video' ? (
    <VideoIcon size={size} />
  ) : (
    <AudioLines size={size} />
  )

export const groupTitle = (group: 'connected' | 'canvas' | 'library', language: 'zh' | 'en'): string =>
  (language === 'zh'
    ? { connected: '已连接素材', canvas: '画板可用素材', library: '从素材库选择' }
    : { connected: 'Connected material', canvas: 'Available on canvas', library: 'Choose from library' })[group]

export const candidateStatus = (candidate: VideoPromptMaterialMentionCandidate, language: 'zh' | 'en'): string => {
  if (!candidate.available) {
    const errors = getCopy(language).rendererErrors as Readonly<Record<string, string>>
    return candidate.disabledReason
      ? (errors[candidate.disabledReason] ?? (language === 'zh' ? '不可用' : 'Unavailable'))
      : language === 'zh'
        ? '不可用'
        : 'Unavailable'
  }
  if (candidate.bindingMode === 'imported') return language === 'zh' ? '导入的固定结果' : 'Imported fixed result'
  if (candidate.selectionOrigin === 'uploaded_asset') return language === 'zh' ? '上传素材' : 'Uploaded material'
  if (candidate.bindingMode === 'pinned') return language === 'zh' ? '固定版本' : 'Pinned version'
  return language === 'zh' ? '跟随当前版本' : 'Follow active version'
}

export const editorMenuStyle = (
  position: Readonly<{ left: number; maxHeight: number; top: number }>,
): CSSProperties => ({
  left: position.left,
  maxHeight: `${position.maxHeight}px`,
  minHeight: '96px',
  position: 'fixed',
  top: position.top,
  width: 'min(320px, calc(100vw - 16px))',
  zIndex: 65,
})

type MenuAnchor = HTMLElement | Pick<DOMRect, 'bottom' | 'left' | 'top'>

const menuAnchorRect = (anchor: MenuAnchor): Pick<DOMRect, 'bottom' | 'left' | 'top'> =>
  anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor

export const menuPositionFor = (anchor: MenuAnchor): Readonly<{ left: number; maxHeight: number; top: number }> => {
  const rect = menuAnchorRect(anchor)
  const safeEdge = 8
  const margin = 6
  const maxMenuHeight = 280
  const availableAbove = Math.max(0, rect.top - safeEdge)
  const availableBelow = Math.max(0, window.innerHeight - rect.bottom - safeEdge)
  const openAbove = availableBelow < 160 && availableAbove > availableBelow
  const availableHeight = openAbove ? availableAbove : availableBelow
  const maxHeight = Math.min(maxMenuHeight, Math.max(96, availableHeight - margin))
  return {
    left: Math.max(safeEdge, Math.min(rect.left, window.innerWidth - 320 - safeEdge)),
    maxHeight,
    top: openAbove ? Math.max(safeEdge, rect.top - maxHeight - margin) : Math.max(safeEdge, rect.bottom + margin),
  }
}

import {
  Box,
  Cloud,
  FolderOpen,
  NotebookTabs,
  PanelsTopLeft,
  Copy,
  HardDrive,
  Image as ImageIcon,
  ImagePlus,
  type LucideIcon,
  Maximize2,
  MessageSquarePlus,
  Music2,
  Play,
  Trash2,
  Unlink2,
  UserRound,
  Video,
  WandSparkles,
} from 'lucide-react'
import { getCopy } from '../../i18n'
import type { CanvasCommand, CanvasMenuState } from '../../workflow/canvasCommandModel'

type CanvasMenuItemBase = Readonly<{
  label: string
  icon: LucideIcon
  mutates: boolean
  danger?: boolean
}>

export type CanvasMenuItem = CanvasMenuItemBase & Readonly<{ command: CanvasCommand }>

export const canvasMenuItems = (state: CanvasMenuState, language: 'zh' | 'en'): readonly CanvasMenuItem[] => {
  const t = getCopy(language).contextMenu
  const target = state.target

  if (target.kind === 'pane') {
    return [
      {
        label: t.textNode,
        icon: MessageSquarePlus,
        command: { type: 'create-text', position: state.flowPoint },
        mutates: true,
      },
      {
        label: t.imageNode,
        icon: ImageIcon,
        command: { type: 'create-image', position: state.flowPoint },
        mutates: true,
      },
      {
        label: t.videoNode,
        icon: Video,
        command: { type: 'create-video', position: state.flowPoint },
        mutates: true,
      },
      {
        label: t.audioNode,
        icon: Music2,
        command: { type: 'create-audio', position: state.flowPoint },
        mutates: true,
      },
      {
        label: language === 'zh' ? '分镜节点' : 'Storyboard node',
        icon: NotebookTabs,
        command: { type: 'create-storyboard', position: state.flowPoint },
        mutates: true,
      },
      {
        label: language === 'zh' ? '3D 导演台节点' : '3D Director node',
        icon: Box,
        command: { type: 'create-director', position: state.flowPoint },
        mutates: true,
      },
      {
        label: language === 'zh' ? '图片编辑 节点' : 'Image editor node',
        icon: ImagePlus,
        command: { type: 'create-photocraft', position: state.flowPoint },
        mutates: true,
      },
      {
        label: language === 'zh' ? '时间轴节点' : 'Timeline node',
        icon: PanelsTopLeft,
        command: { type: 'create-sequence', position: state.flowPoint },
        mutates: true,
      },
      {
        label: language === 'zh' ? '从素材添加' : 'Add from assets',
        icon: FolderOpen,
        command: { type: 'open-assets', position: state.flowPoint },
        mutates: true,
      },
      {
        label: t.fit,
        icon: Maximize2,
        command: { type: 'fit-view' },
        mutates: false,
      },
    ]
  }

  if (target.kind === 'edge') {
    return [
      {
        label: t.deleteEdge,
        icon: Unlink2,
        command: { type: 'delete-edge', edgeId: target.id },
        mutates: true,
        danger: true,
      },
    ]
  }

  if (target.nodeType === 'video_generation' || target.nodeType === 'image_generation') {
    return [
      {
        label: t.run,
        icon: Play,
        command: { type: 'run-node', nodeId: target.id },
        mutates: true,
      },
      {
        label: t.duplicate,
        icon: Copy,
        command: { type: 'duplicate-branch', nodeId: target.id },
        mutates: true,
      },
      {
        label:
          target.nodeType === 'image_generation'
            ? language === 'zh'
              ? '图片编辑'
              : 'Edit image'
            : language === 'zh'
              ? '视频编辑'
              : 'Edit video',
        icon: WandSparkles,
        command: { type: 'create-edit-branch', nodeId: target.id },
        mutates: true,
      },
      {
        label: language === 'zh' ? '保存到本地素材' : 'Save to local assets',
        icon: HardDrive,
        command: { type: 'save-output', nodeId: target.id, targetLibrary: 'local' },
        mutates: false,
      },
      {
        label: language === 'zh' ? '保存到云端素材' : 'Save to cloud assets',
        icon: Cloud,
        command: { type: 'save-output', nodeId: target.id, targetLibrary: 'public_url' },
        mutates: false,
      },
      {
        label: language === 'zh' ? '保存到本地人像分类' : 'Save to local portraits',
        icon: UserRound,
        command: { type: 'save-output', nodeId: target.id, targetLibrary: 'portrait' },
        mutates: false,
      },
      {
        label: t.deleteNode,
        icon: Trash2,
        command: { type: 'delete-node', nodeId: target.id },
        mutates: true,
        danger: true,
      },
    ]
  }

  if (target.nodeType === 'audio_generation') {
    return [
      {
        label: t.deleteNode,
        icon: Trash2,
        command: { type: 'delete-node', nodeId: target.id },
        mutates: true,
        danger: true,
      },
    ]
  }

  if (target.nodeType === 'text_generation') {
    return [
      {
        label: t.run,
        icon: Play,
        command: { type: 'run-node', nodeId: target.id },
        mutates: true,
      },
      {
        label: t.deleteNode,
        icon: Trash2,
        command: { type: 'delete-node', nodeId: target.id },
        mutates: true,
        danger: true,
      },
    ]
  }

  return [
    {
      label:
        target.nodeType === 'image_asset' || target.nodeType === 'video_asset' || target.nodeType === 'audio_asset'
          ? t.removeImage
          : t.deleteNode,
      icon: Trash2,
      command: { type: 'delete-node', nodeId: target.id },
      mutates: true,
      danger: true,
    },
  ]
}

import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'

export type ReferenceImageTrayProps = Readonly<{
  items: readonly StagedReferenceTrayItem[]
  language: InterfaceLanguage
  maxReferenceImages: number
  disabled?: boolean
  /** Chat/model/mode witness; late imports must not mutate a subsequently mounted target. */
  contextKey?: string
  onPickReferences: () => Promise<readonly StagedReferenceTrayItem[]>
  onStageFiles: (files: readonly File[]) => Promise<readonly StagedReferenceTrayItem[]>
  onReleaseReferences: (referenceIds: readonly string[]) => Promise<void>
  onChange: (items: readonly StagedReferenceTrayItem[]) => void
}>

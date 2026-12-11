import type { CreativeObjectRef } from './tools'
export type CreativeArtifactRef = CreativeObjectRef | Readonly<{ kind: 'document'; id: string; revision?: number }>

/** Product-only card data. No runtime payload, private filesystem path or provider URL. */
export type CreativeArtifactPresentation = Readonly<{
  ref: CreativeArtifactRef; title: string
  state: 'available' | 'processing' | 'outcome_unknown' | 'unavailable' | 'trashed'
  readOnly: boolean; openable: boolean; sourceRevision?: number
  mediaKind?: 'text' | 'image' | 'video' | 'audio'; text?: string; mediaUrl?: string
  /** Ordered, byte-verified originals of the exact Chat image task. */
  imageDelivery?: Readonly<{ requestedCount: number; originals: readonly Readonly<{ id: string; outputIndex: number; mediaUrl: string }>[] }>
  reasonCode?: 'generation_failed' | 'generation_cancelled' | 'original_missing' | 'object_missing' | 'version_missing' | 'not_completed' | 'recycled'
}>

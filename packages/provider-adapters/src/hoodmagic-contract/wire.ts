export type HoodMagicVideoWireVariant = 'seedance' | 'openai-video'

export interface HoodMagicWireError {
  code?: string
  message: string
}

export interface HoodMagicVideoCreateWire {
  variant: HoodMagicVideoWireVariant
  taskId: string
  rawStatus?: string
  model?: string
  progress?: number | string
  createdAtSeconds?: number
}

export interface HoodMagicVideoTaskWire {
  variant: HoodMagicVideoWireVariant
  taskId: string
  rawStatus: string
  model?: string
  progress?: number | string
  createdAtSeconds?: number
  completedAtSeconds?: number
  videoUrl?: string
  generateAudio?: boolean
  usage?: {
    totalTokens?: number
    completionTokens?: number
  }
  error?: HoodMagicWireError
}

export type HoodMagicAssetTypeWire = 'Image' | 'Video' | 'Audio'

export interface HoodMagicAssetWire {
  id: string
  name: string
  sourceUrl?: string
  assetUrl?: string
  assetType: HoodMagicAssetTypeWire
  rawStatus: string
  createTime: string
}

export interface HoodMagicAssetListWire {
  items: HoodMagicAssetWire[]
  totalCount: number
  pageNumber: number
  pageSize: number
}

export interface HoodMagicAssetCreateWire {
  assetId: string
  assetUrl?: string
  rawStatus?: string
}

export interface HoodMagicAssetIdentityWire {
  assetId: string
}

export interface HoodMagicSuccessWire {
  ok: true
}

export interface HoodMagicAssetGroupWire {
  id: number
  name: string
  groupName: string
  isDefault: boolean
  assetCount: number
}

export interface HoodMagicAssetGroupCreateWire {
  groupName: string
}

export type HoodMagicVideoStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'

export interface HoodMagicMappedVideoTask {
  provider: 'hoodmagic'
  providerTaskId: string
  status: HoodMagicVideoStatus
  rawStatus: string
  model?: string
  progress?: number | string
  createdAt?: string
  completedAt?: string
  videoUrl?: string
  generateAudio?: boolean
  usage?: HoodMagicVideoTaskWire['usage']
  error?: {
    providerCode?: string
    message: string
  }
}

export type HoodMagicAssetStatus = 'processing' | 'active' | 'failed' | 'unknown'

export interface HoodMagicMappedAsset {
  id: string
  name: string
  sourceUrl?: string
  assetUrl?: string
  assetType: HoodMagicAssetTypeWire
  status: HoodMagicAssetStatus
  rawStatus: string
  createTime: string
}

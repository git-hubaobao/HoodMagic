import type { InterfaceLanguage } from '@hoodmagic/storage'

import { enCoreCopy, zhCoreCopy } from './core'
import { enAssetsCopy, zhAssetsCopy } from './features/assets'
import { enCanvasCopy, zhCanvasCopy } from './features/canvas'
import { enGenerationCopy, zhGenerationCopy } from './features/generation'
import { enSettingsCopy, zhSettingsCopy } from './features/settings'
import { enUsageCopy, zhUsageCopy } from './features/usage'
import type { LocaleShape } from './localeSchema'

export const zh = {
  ...zhCoreCopy,
  ...zhAssetsCopy,
  ...zhGenerationCopy,
  ...zhSettingsCopy,
  ...zhUsageCopy,
  ...zhCanvasCopy,
} as const

export type AppCopy = LocaleShape<typeof zh>

export const en = {
  ...enCoreCopy,
  ...enAssetsCopy,
  ...enGenerationCopy,
  ...enSettingsCopy,
  ...enUsageCopy,
  ...enCanvasCopy,
} satisfies AppCopy

export const catalog: Record<InterfaceLanguage, AppCopy> = { zh, en }

export const getCopy = (language: InterfaceLanguage): AppCopy => catalog[language]

import type { InterfaceLanguage } from '@hoodmagic/storage'

import type { CanvasOperationalState } from './canvasNodeState'

const copy = {
  zh: {
    stale: '输入或配置已变化',
    missing: '结果缺失',
    unconfigured: '模型未配置',
    offline: '离线',
  },
  en: {
    stale: 'Stale',
    missing: 'Missing',
    unconfigured: 'Unconfigured',
    offline: 'Offline',
  },
} as const satisfies Record<InterfaceLanguage, Record<CanvasOperationalState, string>>

export const canvasNodeStateLabel = (language: InterfaceLanguage, state: CanvasOperationalState): string =>
  copy[language][state]

import type { VideoTaskStatus } from '@hoodmagic/video-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { JSX } from 'react'

import { videoTaskStatusLabel } from '../i18n'

export function StatusBadge({
  status,
  language,
}: {
  status: VideoTaskStatus
  language: InterfaceLanguage
}): JSX.Element {
  return <span className={`status-badge status-${status}`}>{videoTaskStatusLabel(status, language)}</span>
}

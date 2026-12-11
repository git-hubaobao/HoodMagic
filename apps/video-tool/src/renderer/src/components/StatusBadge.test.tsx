import type { VideoTaskStatus } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { StatusBadge } from './StatusBadge'

const expected: Record<VideoTaskStatus, readonly [string, string]> = {
  queued: ['排队中', 'Queued'],
  running: ['生成中', 'Running'],
  succeeded: ['成功', 'Succeeded'],
  failed: ['失败', 'Failed'],
  cancelled: ['已取消', 'Cancelled'],
  expired: ['已过期', 'Expired'],
  unknown: ['未知', 'Unknown'],
}

describe('StatusBadge', () => {
  it.each(Object.entries(expected) as Array<[VideoTaskStatus, readonly [string, string]]>)(
    'localizes %s without changing its semantic status class',
    (status, labels) => {
      const zh = renderToStaticMarkup(<StatusBadge language="zh" status={status} />)
      const en = renderToStaticMarkup(<StatusBadge language="en" status={status} />)

      expect(zh).toContain(`status-${status}`)
      expect(en).toContain(`status-${status}`)
      expect(zh).toContain(labels[0])
      expect(en).toContain(labels[1])
      expect(zh).not.toBe(en)
    },
  )
})

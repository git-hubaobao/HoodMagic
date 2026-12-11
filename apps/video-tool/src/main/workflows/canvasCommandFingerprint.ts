import { createHash } from 'node:crypto'
import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value
export const canvasCommandFingerprint = (command: CanvasCommandEnvelope): string =>
  createHash('sha256')
    .update(JSON.stringify(canonical(command)))
    .digest('hex')

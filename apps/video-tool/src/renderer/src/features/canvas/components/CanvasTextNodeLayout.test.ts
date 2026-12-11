import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const canvasStyles = readFileSync(new URL('../../../canvas.css', import.meta.url), 'utf8')

describe('Canvas text node layout', () => {
  it('keeps TXT generation nodes at a readable landscape geometry while preserving selectable editing surfaces', () => {
    expect(canvasStyles).toMatch(
      /\.workflow-node-text-generator\s*\{[^}]*inline-size:\s*360px;[^}]*block-size:\s*240px;[^}]*aspect-ratio:\s*3\s*\/\s*2;/su,
    )
    expect(canvasStyles).toMatch(
      /\.workflow-node-text-generator[^}]*\.workflow-text-preview textarea[^}]*user-select:\s*text;/su,
    )
  })
})

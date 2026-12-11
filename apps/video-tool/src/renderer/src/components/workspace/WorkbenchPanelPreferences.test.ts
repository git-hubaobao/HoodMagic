import { describe, expect, it } from 'vitest'
import { clampWorkbenchPanelWidth, readWorkbenchPanelPreferences } from './WorkbenchPanelPreferences'

describe('Workbench panel preference compatibility', () => {
  it('starts expanded at 240 and tolerates missing, malformed and unavailable storage', () => {
    for (const value of [null, '{', 'null', '[]', 'false', '{}']) {
      expect(readWorkbenchPanelPreferences({ getItem: () => value })).toEqual({ width: 240, collapsed: false })
    }
    expect(
      readWorkbenchPanelPreferences({
        getItem: () => {
          throw new Error('Storage denied')
        },
      }),
    ).toEqual({ width: 240, collapsed: false })
  })
  it('restores valid persisted layout and clamps old or corrupt widths', () => {
    expect(readWorkbenchPanelPreferences({ getItem: () => '{"width":288,"collapsed":true}' })).toEqual({
      width: 288,
      collapsed: true,
    })
    expect(readWorkbenchPanelPreferences({ getItem: () => '{"width":999,"collapsed":"false"}' })).toEqual({
      width: 320,
      collapsed: false,
    })
    expect(readWorkbenchPanelPreferences({ getItem: () => '{"width":123,"collapsed":false}' })).toEqual({
      width: 200,
      collapsed: false,
    })
    for (const invalid of [NaN, Infinity, -Infinity]) expect(clampWorkbenchPanelWidth(invalid)).toBe(240)
  })
})

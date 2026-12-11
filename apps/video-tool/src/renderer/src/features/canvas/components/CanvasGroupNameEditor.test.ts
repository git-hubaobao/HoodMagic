import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { CANVAS_GROUP_NAME_MAX_LENGTH, validateCanvasGroupName } from './CanvasGroupNameEditor'

const source = readFileSync(new URL('./CanvasGroupNameEditor.tsx', import.meta.url), 'utf8')

describe('CanvasGroupNameEditor', () => {
  it('normalizes a valid name and rejects empty, control-character, and oversized names before a mutation intent', () => {
    expect(validateCanvasGroupName('  产品素材  ')).toEqual({ ok: true, value: '产品素材' })
    expect(validateCanvasGroupName('   ')).toEqual({ message: '编组名称不能为空。', ok: false })
    expect(validateCanvasGroupName('素材\u0007')).toEqual({ message: '编组名称不能包含控制字符。', ok: false })
    expect(validateCanvasGroupName('a'.repeat(CANVAS_GROUP_NAME_MAX_LENGTH + 1))).toEqual({
      message: `编组名称不能超过 ${CANVAS_GROUP_NAME_MAX_LENGTH} 个字符。`,
      ok: false,
    })
  })

  it('keeps one text-only edit target with F2, commit, cancel, IME and blur on the isolated surface', () => {
    expect(source).toContain('canvas-group-frame__name-shell nodrag nopan nowheel')
    expect(source).toContain('canvas-group-frame__name')
    expect(source).toContain('canvas-group-frame__name-input nodrag nopan nowheel')
    expect(source).not.toContain('canvas-group-frame__name-edit')
    expect(source.match(/<button\b/gu)).toHaveLength(1)
    expect(source).toContain('if (canRename) beginEditing()')
    expect(source).toContain('else onSelectGroup()')
    expect(source).toContain("data-editing={editing ? 'true' : 'false'}")
    expect(source).toContain("event.key !== 'F2'")
    expect(source).toContain("event.key === 'Enter'")
    expect(source).toContain("event.key === 'Escape'")
    expect(source).toContain('onBlur={onInputBlur}')
    expect(source).not.toContain('Pencil')
    expect(source).not.toContain('canvas-group-frame__name-icon')
    expect(source).toContain('composingRef.current || event.nativeEvent.isComposing')
    expect(source).toContain('onPointerDown={stopPointerPropagation}')
    expect(source).toContain('onPointerMove={stopPointerPropagation}')
    expect(source).toContain('onPointerUp={stopPointerPropagation}')
    expect(source).toContain('onPointerCancel={stopPointerPropagation}')
    expect(source).toContain("aria-invalid={error ? 'true' : undefined}")
  })

  it('does not silently close an editor whose Main-backed callback rejects the rename', () => {
    expect(source).toContain('if (accepted === false)')
    expect(source).toContain("setError('无法保存编组名称。')")
    expect(source).toContain('.then(() => onRenameGroup(groupId, validation.value))')
    expect(source).toContain('if (!canRename && editing) cancelEditing()')
  })
})

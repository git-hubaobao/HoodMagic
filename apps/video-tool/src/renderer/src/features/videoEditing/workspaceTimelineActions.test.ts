import { describe, expect, it, vi } from 'vitest'
import { runTimelineAction, timelineActionForKey, timelineActions, type TimelineActionContext } from './workspaceTimelineActions'

function key(value: string, modifiers: Partial<Parameters<typeof timelineActionForKey>[0]> = {}) {
  return timelineActionForKey({ key: value, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
    isComposing: false, keyCode: 0, defaultPrevented: false, ...modifiers })
}

describe('timeline actions', () => {
  it('dispatches both delete choices through the same command without changing their ripple semantics', () => {
    const context: TimelineActionContext = { disabled: false, canSplit: true, canDelete: true, canCopy: true, canPaste: true,
      onSplit: vi.fn(), onDelete: vi.fn(), onCopy: vi.fn(), onPaste: vi.fn() }
    expect(key('Delete')).toBe('delete')
    expect(key('Delete', { shiftKey: true })).toBe('rippleDelete')
    expect(runTimelineAction(key('Delete')!, context)).toBe(true)
    expect(runTimelineAction(key('Delete', { shiftKey: true })!, context)).toBe(true)
    expect(context.onDelete).toHaveBeenNthCalledWith(1, false)
    expect(context.onDelete).toHaveBeenNthCalledWith(2, true)
    expect(runTimelineAction('delete', { ...context, canDelete: false })).toBe(false)
    expect(runTimelineAction('rippleDelete', { ...context, disabled: true })).toBe(false)
    expect(context.onDelete).toHaveBeenCalledTimes(2)
  })

  it('keeps copy read-only and requires eligible split/paste commands', () => {
    const context: TimelineActionContext = { disabled: true, canSplit: true, canDelete: true, canCopy: true, canPaste: true,
      onSplit: vi.fn(), onDelete: vi.fn(), onCopy: vi.fn(), onPaste: vi.fn() }
    expect(runTimelineAction(key('c', { ctrlKey: true })!, context)).toBe(true)
    expect(runTimelineAction(key('v', { metaKey: true })!, context)).toBe(false)
    expect(runTimelineAction(key('s')!, context)).toBe(false)
    expect(context.onCopy).toHaveBeenCalledOnce()
    expect(context.onPaste).not.toHaveBeenCalled()
    expect(timelineActions.split.enabled({ ...context, disabled: false, canSplit: false })).toBe(false)
    expect(runTimelineAction('split', { ...context, disabled: false })).toBe(true)
    expect(runTimelineAction('paste', { ...context, disabled: false })).toBe(true)
  })

  it('leaves IME, already-consumed keys, and modified unrelated keys alone', () => {
    expect(key('s', { isComposing: true })).toBeUndefined()
    expect(key('Delete', { keyCode: 229 })).toBeUndefined()
    expect(key('Delete', { defaultPrevented: true })).toBeUndefined()
    expect(key('c', { altKey: true, ctrlKey: true })).toBeUndefined()
    expect(key('s', { ctrlKey: true })).toBeUndefined()
    expect(key('ArrowLeft')).toBeUndefined()
  })
})

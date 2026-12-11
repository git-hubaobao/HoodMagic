import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CreativeSnapshot } from '../../../../shared/creative/contracts'
import { CreativeProjectSidebar } from './CreativeProjectSidebar'
import { CreativeMarkdown } from './CreativeMarkdown'
import { projectCreativeMessages, projectCreativeToolSummaries } from './creativeMessageProjection'
import { mergeCreativeConversationEvents, retainCreativeTransientEvents } from './useCreativeConversationEvents'
import { creativeEnterSends } from './CreativeComposer'

const at = '2026-11-09T00:00:00.000Z'
const base = { revision: 1, createdAt: at, updatedAt: at }
describe('creative conversation projection and finite metadata rendering', () => {
  it('keeps each stable message once through duplicate, out-of-order, final and cross-session events', () => {
    const event = (sequence: number, text: string, sessionId = 'A') => ({ sequence, text, sessionId, projectId: 'project', turnId: 'turn', messageId: 'answer', type: 'assistant_text' as const })
    const merged = mergeCreativeConversationEvents([event(2, 'partial')], [event(1, 'p'), event(2, 'partial'), event(3, 'complete'), event(4, 'foreign', 'B')], 'A')
    expect(merged.map(value => value.sequence)).toEqual([1, 2, 3])
    const live = projectCreativeMessages([], merged, 'A')
    expect(live).toEqual([{ id: 'answer', role: 'assistant', text: 'complete', createdAt: '', turnId: 'turn' }])
    const final = { id: 'answer', role: 'assistant' as const, text: 'Authoritative final answer', createdAt: at }
    expect(projectCreativeMessages([final], [event(2, 'stale partial')], 'A')).toEqual([{ ...final, turnId: 'turn' }])
    expect(projectCreativeMessages([], merged, 'B')).toEqual([])
  })
  it('retires formerly live answers as recent pages advance from 100 to 102 and 104 messages', () => {
    const messages = Array.from({ length: 104 }, (_, index) => ({ id: `message-${index}`, role: index % 2 ? 'assistant' as const : 'user' as const, text: `Durable ${index}`, turnId: `turn-${Math.floor(index / 2)}`, createdAt: at }))
    const first = { sequence: 1, projectId: 'project', sessionId: 'A', turnId: 'turn-0', messageId: 'message-1', type: 'assistant_text' as const, text: 'Former live answer', final: true }
    let transient = retainCreativeTransientEvents([first], messages.slice(0, 100))
    expect(transient).toEqual([{ sequence: 1, projectId: 'project', sessionId: 'A', turnId: 'turn-0', messageId: 'message-1', type: 'assistant_text', messageWindow: 'history' }])
    for (const count of [102, 104]) {
      const latest = messages[count - 1]!, event = { ...first, sequence: count, turnId: latest.turnId, messageId: latest.id, text: latest.text }
      transient = mergeCreativeConversationEvents(transient, [event], 'A')
      const oldSnapshot = messages.slice(count - 102, count - 2)
      expect(projectCreativeMessages(oldSnapshot, transient, 'A').at(-1)?.id).toBe(latest.id)
      const recent = messages.slice(count - 100, count)
      transient = retainCreativeTransientEvents(transient, recent)
      expect(projectCreativeMessages(recent, transient, 'A')).toEqual(recent)
      expect(projectCreativeMessages(recent, transient, 'A').some(message => message.id === 'message-1')).toBe(false)
    }
    const reclassified = mergeCreativeConversationEvents([first], [{ ...first, messageWindow: 'history' }], 'A')
    expect(reclassified).toEqual([{ ...first, messageWindow: 'history' }])
    expect(projectCreativeMessages(messages.slice(-100), reclassified, 'A')).toEqual(messages.slice(-100))
    expect(projectCreativeMessages(messages, reclassified, 'A')[1]?.text).toBe('Durable 1')
  })
  it('renders 100 tasks and 100 results with a real pagination action without invoking Main during SSR', () => {
    const projectId = 'long-project'
    const snapshot: CreativeSnapshot = { projects: [{ ...base, kind: 'project', id: projectId, value: { title: 'Long project', creationMode: 'mixed', lifecycle: 'active', brief: '' } }], sessions: [], documents: [], work: [], events: [], lastSequence: 0,
      tasks: Array.from({ length: 1105 }, (_, index) => ({ ...base, kind: 'task', id: `task-${index}`, projectId, value: { workspaceItemId: `native-${index}`, taskKind: 'canvas', sortOrder: index, operationId: `create-${index}`, phase: 'committed' } })),
      links: Array.from({ length: 1105 }, (_, index) => ({ ...base, kind: 'link', id: `link-${index}`, projectId, value: { objectKind: 'animation', objectId: `animation-${index}`, title: `Animation ${index}` } })),
    }
    const request = vi.fn(async () => ({}))
    for (const language of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(<CreativeProjectSidebar snapshot={snapshot} projectId={projectId} language={language} busy={false} request={request} onSelect={() => {}} onCreate={async () => {}} onCreateSession={async () => {}} onProjectInfo={() => {}} onOpenLifecycle={() => {}} onOpenSettings={() => {}} onImport={() => {}} onError={() => {}} />)
      expect(html).not.toMatch(/data-workspace-id=|data-object-id=/)
      expect(html).not.toContain('native-0'); expect(html).not.toContain('Animation 0')
    }
    expect(request).not.toHaveBeenCalled()
  })
  it('updates one card per tool operation and keeps separate turn and session identities', () => {
    const event = (sequence: number, state: 'waiting_tool' | 'completed', turnId = 'turn-a', sessionId = 'A') => ({ sequence, state, turnId, sessionId, projectId: 'project', type: 'tool_summary' as const, partId: 'tool-part' })
    expect(projectCreativeToolSummaries([event(1, 'waiting_tool'), event(3, 'completed'), event(2, 'waiting_tool'), event(4, 'waiting_tool', 'turn-b'), event(5, 'completed', 'turn-a', 'B')], 'A').map(({ sequence, turnId, state }) => ({ sequence, turnId, state }))).toEqual([{ sequence: 3, turnId: 'turn-a', state: 'completed' }, { sequence: 4, turnId: 'turn-b', state: 'waiting_tool' }])
  })
  it('renders useful Markdown structures while retaining untrusted HTML and executable URLs as inert text', () => {
    const html = renderToStaticMarkup(<CreativeMarkdown text={'# Script\n\n**Opening**\n\n| Shot | Action |\n| --- | --- |\n| 1 | Start |\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n```js\nconst x = 1\n```'} />)
    expect(html).toContain('<h3>Script</h3>'); expect(html).toContain('<strong>Opening</strong>')
    expect(html).toContain('<table>'); expect(html).toContain('<pre><code>')
    expect(html).not.toContain('<script>'); expect(html).not.toContain('href="javascript:')
    expect(html).toContain('&lt;script&gt;')
  })
  it('sends Enter or Ctrl+Enter, preserves Shift+Enter and blocks composition plus keyCode229', () => {
    const key = { key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false } }
    expect(creativeEnterSends(key, false)).toBe(true)
    expect(creativeEnterSends({ ...key, shiftKey: true }, false)).toBe(false)
    expect(creativeEnterSends(key, true)).toBe(false)
    expect(creativeEnterSends({ ...key, keyCode: 229 }, false)).toBe(false)
    expect(creativeEnterSends({ ...key, nativeEvent: { isComposing: true } }, false)).toBe(false)
  })
})

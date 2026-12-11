import { expect, it, vi } from 'vitest'
import { EDIT_PROJECT_IPC } from '../../shared/ipc/editProjects'
import type { EditProjectMedia } from './EditProjectMedia'
import type { EditProjectService } from './EditProjectService'
import { registerEditProjectIpc } from './registerEditProjectIpc'

it('checks trusted frames for commands and events, including navigation after a successful call', async () => {
  const handlers = new Map<string, (event: unknown, input?: unknown) => unknown>()
  const frame = { send: vi.fn() }, otherFrame = { send: vi.fn() }
  const trustedEvent = { sender: { isDestroyed: () => false }, senderFrame: frame }
  let allowed = true
  let notify: ((project: unknown) => void) | undefined
  const list = vi.fn(async () => []), unsubscribe = vi.fn()
  const service = { list, observe: (callback: typeof notify) => { notify = callback; return unsubscribe } }
  const registration = registerEditProjectIpc({ handle: (key: string, handle: never) => handlers.set(key, handle),
    removeHandler: (key: string) => { handlers.delete(key) } } as never, service as unknown as EditProjectService, {} as EditProjectMedia,
  ({ senderFrame }) => allowed && senderFrame === frame as never)
  expect(() => handlers.get(EDIT_PROJECT_IPC.list)!({ ...trustedEvent, senderFrame: otherFrame })).toThrow('sender_denied')
  expect(list).not.toHaveBeenCalled()
  await handlers.get(EDIT_PROJECT_IPC.list)!(trustedEvent)
  notify?.({ id: 'known-edit-project' })
  expect(frame.send).toHaveBeenCalledWith(EDIT_PROJECT_IPC.changed, { id: 'known-edit-project' })
  allowed = false
  notify?.({ id: 'not-delivered' })
  expect(frame.send).toHaveBeenCalledTimes(1)
  expect(otherFrame.send).not.toHaveBeenCalled()
  registration.dispose()
  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(handlers.size).toBe(0)
})

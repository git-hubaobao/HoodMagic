import { AsyncLocalStorage } from 'node:async_hooks'

// The private file has a separate, authoritative edits document. Its board
// stores only the original recovery node. Never change ordinary exports.
const privateCapture = new AsyncLocalStorage<true>()
export const withProjectFileEditCapture = <T>(collect: () => Promise<T>): Promise<T> => privateCapture.run(true, collect)
export const isProjectFileEditCapture = () => privateCapture.getStore() === true

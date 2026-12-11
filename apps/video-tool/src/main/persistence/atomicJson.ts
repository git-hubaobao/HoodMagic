import { randomUUID } from 'node:crypto'
import { link, open, rename, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

const pathQueues = new Map<string, Promise<void>>()
// Windows indexing/security scanners can hold a just-written configuration for hundreds of milliseconds.
// Keep replacement atomic and bounded; never unlink the previous configuration.
const windowsRenameRetryDelaysMs = [10, 25, 50, 100, 200, 400, 800] as const

type AtomicRenameOperation = (temporaryPath: string, targetPath: string) => Promise<void>
type AtomicRenameRetryOptions = Readonly<{
  isWindows?: boolean
  renameOperation?: AtomicRenameOperation
  retryDelaysMs?: readonly number[]
  sleep?: (delayMs: number) => Promise<void>
}>

const retryableWindowsRenameConflict = (error: unknown): boolean => {
  if (!error || typeof error !== 'object' || !('code' in error)) return false
  return error.code === 'EPERM' || error.code === 'EBUSY'
}

const sleepForRenameRetry = (delayMs: number): Promise<void> =>
  new Promise((resolveSleep) => {
    setTimeout(resolveSleep, delayMs)
  })

export const retryAtomicJsonRename = async (
  temporaryPath: string,
  targetPath: string,
  {
    isWindows = process.platform === 'win32',
    renameOperation = rename,
    retryDelaysMs = windowsRenameRetryDelaysMs,
    sleep = sleepForRenameRetry,
  }: AtomicRenameRetryOptions = {},
): Promise<void> => {
  for (const delayMs of [...retryDelaysMs, undefined]) {
    try {
      await renameOperation(temporaryPath, targetPath)
      return
    } catch (error) {
      if (!isWindows || !retryableWindowsRenameConflict(error) || delayMs === undefined) {
        throw error
      }
      await sleep(delayMs)
    }
  }
}

export const serializeJsonPathOperation = async <T>(targetPath: string, operation: () => Promise<T>): Promise<T> => {
  const absoluteTargetPath = resolve(targetPath)
  const previous = pathQueues.get(absoluteTargetPath) ?? Promise.resolve()
  const result = previous.catch(() => undefined).then(operation)
  const settled = result.then(
    () => undefined,
    () => undefined,
  )
  pathQueues.set(absoluteTargetPath, settled)

  try {
    return await result
  } finally {
    if (pathQueues.get(absoluteTargetPath) === settled) {
      pathQueues.delete(absoluteTargetPath)
    }
  }
}

export const atomicWriteJson = async (targetPath: string, value: unknown): Promise<void> => {
  const absoluteTargetPath = resolve(targetPath)
  const temporaryPath = join(
    dirname(absoluteTargetPath),
    `.${basename(absoluteTargetPath)}.${process.pid}.${randomUUID()}.tmp`,
  )
  const contents = JSON.stringify(value, null, 2)
  const handle = await open(temporaryPath, 'wx')

  try {
    await handle.writeFile(contents, 'utf8')
    await handle.sync()
    await handle.close()
    await retryAtomicJsonRename(temporaryPath, absoluteTargetPath)
  } catch (error) {
    await handle.close().catch(() => undefined)
    await unlink(temporaryPath).catch(() => undefined)
    throw error
  }
}

export const atomicPublishFileIfAbsent = async (
  targetPath: string,
  contents: Uint8Array,
): Promise<'published' | 'exists'> => {
  const absoluteTargetPath = resolve(targetPath)
  const temporaryPath = join(
    dirname(absoluteTargetPath),
    `.${basename(absoluteTargetPath)}.${process.pid}.${randomUUID()}.tmp`,
  )
  const handle = await open(temporaryPath, 'wx')
  let handleClosed = false

  try {
    await handle.writeFile(contents)
    await handle.sync()
    await handle.close()
    handleClosed = true

    try {
      await link(temporaryPath, absoluteTargetPath)
      return 'published'
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
        return 'exists'
      }
      throw error
    }
  } finally {
    if (!handleClosed) {
      await handle.close().catch(() => undefined)
    }
    await unlink(temporaryPath).catch(() => undefined)
  }
}

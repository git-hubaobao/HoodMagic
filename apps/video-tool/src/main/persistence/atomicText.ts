import { randomUUID } from 'node:crypto'
import { link, open, rename, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

const temporaryTextPath = (absoluteTargetPath: string): string =>
  join(dirname(absoluteTargetPath), `.${basename(absoluteTargetPath)}.${process.pid}.${randomUUID()}.tmp`)

const writeSyncedTemporaryText = async (
  targetPath: string,
  contents: string,
): Promise<{ absoluteTargetPath: string; temporaryPath: string }> => {
  const absoluteTargetPath = resolve(targetPath)
  const temporaryPath = temporaryTextPath(absoluteTargetPath)
  const handle = await open(temporaryPath, 'wx')
  let closed = false

  try {
    await handle.writeFile(contents, 'utf8')
    await handle.sync()
    await handle.close()
    closed = true
    return { absoluteTargetPath, temporaryPath }
  } catch (error) {
    if (!closed) await handle.close().catch(() => undefined)
    await unlink(temporaryPath).catch(() => undefined)
    throw error
  }
}

export const atomicPublishTextIfAbsent = async (
  targetPath: string,
  contents: string,
): Promise<'published' | 'exists'> => {
  const { absoluteTargetPath, temporaryPath } = await writeSyncedTemporaryText(targetPath, contents)
  try {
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
    await unlink(temporaryPath).catch(() => undefined)
  }
}

export const atomicWriteText = async (targetPath: string, contents: string): Promise<void> => {
  const { absoluteTargetPath, temporaryPath } = await writeSyncedTemporaryText(targetPath, contents)
  try {
    await rename(temporaryPath, absoluteTargetPath)
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined)
    throw error
  }
}

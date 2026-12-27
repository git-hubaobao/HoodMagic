import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { SaveDialogOptions, SaveDialogReturnValue } from 'electron'
import { atomicWriteJson } from './persistence/atomicJson'

export function exportDestination(directory: string, reuse: () => Promise<boolean>,
  choose: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>) {
  const file = join(directory, 'last-export-directory.json')
  return async (options: SaveDialogOptions) => {
    const remember = await reuse()
    let defaultPath = basename(options.defaultPath ?? 'export').replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_')
    if (remember) {
      try {
        const folder: unknown = JSON.parse(await readFile(file, 'utf8'))
        if (typeof folder === 'string' && isAbsolute(folder) && !folder.startsWith('\\\\') && (await stat(folder)).isDirectory())
          defaultPath = join(folder, defaultPath)
      } catch { /* Fall back to the native dialog for missing or moved folders. */ }
    }
    const result = await choose({ ...options, defaultPath })
    if (remember && !result.canceled && result.filePath)
      await atomicWriteJson(file, dirname(result.filePath)).catch(() => undefined)
    return result
  }
}

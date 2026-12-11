import { ipcMain } from 'electron'
import { googleImageVideoChannels as channels, type GoogleImageVideoApi } from '../../shared/ipc/googleImageVideoInputs'
import { GOOGLE_VIDEO_INPUT_MAX_BYTES } from './GoogleFilesProvider'
import type { GoogleImageVideoInputService } from './GoogleImageVideoInputService'
export function registerGoogleImageVideoIpc(service: GoogleImageVideoInputService): void {
  const owners = new Set<number>()
  const parse = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid video input request.')
    const row = value as Record<string, unknown>
    if (
      Object.keys(row).length !== keys.length ||
      keys.some((key) => !Object.hasOwn(row, key)) ||
      (keys.includes('confirmed') && row.confirmed !== true)
    )
      throw Error('Invalid video input request.')
    for (const key of keys.filter((key) => key !== 'confirmed' && key !== 'bytes'))
      if (
        typeof row[key] !== 'string' ||
        !String(row[key]).trim() ||
        String(row[key]).length > (key === 'url' ? 512 : 256)
      )
        throw Error('Invalid video input request.')
    if (
      keys.includes('bytes') &&
      (!(row.bytes instanceof ArrayBuffer) ||
        row.bytes.byteLength === 0 ||
        row.bytes.byteLength > GOOGLE_VIDEO_INPUT_MAX_BYTES)
    )
      throw Error('Invalid video upload bytes.')
    return row
  }
  ipcMain.handle(channels.list, (_event, input: unknown) =>
    service.list(parse(input, ['modelConfigId']).modelConfigId as string),
  )
  ipcMain.handle(channels.youtube, (_event, input: unknown) =>
    service.attach(
      parse(input, ['modelConfigId', 'requestId', 'url', 'confirmed']) as Parameters<
        GoogleImageVideoApi['attachGoogleImageYoutube']
      >[0],
    ),
  )
  ipcMain.handle(channels.upload, (event, input: unknown) => {
    const row = parse(input, ['modelConfigId', 'requestId', 'bytes', 'name', 'mimeType', 'confirmed']),
      owner = event.sender.id
    if (!owners.has(owner)) {
      owners.add(owner)
      event.sender.once('destroyed', () => {
        owners.delete(owner)
        service.releaseOwner(owner)
      })
    }
    return service.upload(owner, row as Parameters<GoogleImageVideoApi['uploadGoogleImageVideo']>[0])
  })
  ipcMain.handle(channels.query, (_event, input: unknown) => {
    const row = parse(input, ['modelConfigId', 'receiptId'])
    return service.query(row.modelConfigId as string, row.receiptId as string)
  })
  ipcMain.handle(channels.delete, (_event, input: unknown) => {
    const row = parse(input, ['modelConfigId', 'receiptId', 'confirmed'])
    return service.delete(row.modelConfigId as string, row.receiptId as string, true)
  })
  ipcMain.handle(channels.cancel, (event, input: unknown) =>
    service.cancel(event.sender.id, parse(input, ['requestId']).requestId as string),
  )
}

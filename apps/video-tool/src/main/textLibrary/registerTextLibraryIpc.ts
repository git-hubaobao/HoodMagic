import { createHash } from 'node:crypto'
import { extname } from 'node:path'

import {
  getTextLibraryItem,
  listTextLibraryItems,
  sanitizeTextLibraryItems,
  type TextLibraryFormat,
  type TextLibraryItem,
} from '@hoodmagic/storage'

import {
  TEXT_LIBRARY_IPC_CHANNELS,
  type CreateTextLibraryItemRequest,
  type CreateTextLibraryItemResult,
  type ExportTextDocumentRequest,
  type ExportTextDocumentResult,
  type GetTextLibraryItemRequest,
  type ListTextLibraryItemsRequest,
  type RemoveTextLibraryItemResult,
  type TextLibraryItemDto,
  type TextLibraryItemSummary,
} from '../../shared/video'
import type { VideoToolDataStore } from '../videoToolDataStore'

export type TextLibraryIpcHandler = (_event: unknown, ...args: unknown[]) => unknown
export type TextLibraryIpcRegistrar = { handle(channel: string, handler: TextLibraryIpcHandler): void }

export type TextLibraryIpcDependencies = Readonly<{
  dataStore: Pick<VideoToolDataStore, 'readStrict' | 'transact'>
  showSaveDialog(options: {
    defaultPath: string
    filters: Array<{ name: string; extensions: string[] }>
  }): Promise<{ canceled: boolean; filePath?: string }>
  confirmOverwrite(filePath: string): Promise<boolean>
  publishTextIfAbsent(filePath: string, content: string): Promise<'published' | 'exists'>
  writeText(filePath: string, content: string): Promise<void>
  now(): string
  createId(): string
}>

export class TextLibraryIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid text-library IPC request: ${message}`)
    this.name = 'TextLibraryIpcValidationError'
  }
}

export class TextLibraryIpcBoundaryError extends Error {
  readonly code: 'CREATE_FAILED' | 'LIST_FAILED' | 'GET_FAILED' | 'REMOVE_FAILED' | 'EXPORT_FAILED'

  constructor(code: TextLibraryIpcBoundaryError['code']) {
    const descriptions = {
      CREATE_FAILED: 'Unable to save text to the library.',
      LIST_FAILED: 'Unable to list text-library items.',
      GET_FAILED: 'Unable to read the requested text-library item.',
      REMOVE_FAILED: 'Unable to remove the requested text-library item.',
      EXPORT_FAILED: 'Unable to export text.',
    } as const
    super(descriptions[code])
    this.name = 'TextLibraryIpcBoundaryError'
    this.code = code
  }
}

type RequestRecord = Record<string, unknown>
const MAX_REQUEST_BYTES = 1024 * 1024
const MAX_TITLE_LENGTH = 160
const MAX_CONTENT_LENGTH = 200_000
const MAX_SEARCH_LENGTH = 480
const MAX_IDENTIFIER_LENGTH = 256
const MAX_EXPORT_NAME_LENGTH = 120

const assertArgs = (args: unknown[], count: number): void => {
  if (args.length !== count) throw new TextLibraryIpcValidationError(`expected ${count} argument(s).`)
}

const assertRequestSize = (value: unknown): void => {
  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    throw new TextLibraryIpcValidationError('request must be serializable.')
  }
  if (new TextEncoder().encode(serialized).byteLength > MAX_REQUEST_BYTES) {
    throw new TextLibraryIpcValidationError('request is too large.')
  }
}

const exactRecord = (value: unknown, required: readonly string[], optional: readonly string[] = []): RequestRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TextLibraryIpcValidationError('request must be a plain object.')
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TextLibraryIpcValidationError('request must be a plain object.')
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TextLibraryIpcValidationError('symbol fields are not supported.')
  }
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (
    Object.values(descriptors).some(
      (descriptor) => typeof descriptor.get === 'function' || typeof descriptor.set === 'function',
    )
  ) {
    throw new TextLibraryIpcValidationError('accessor fields are not supported.')
  }
  const record = value as RequestRecord
  const allowed = new Set([...required, ...optional])
  const unexpected = Object.keys(record).find((key) => !allowed.has(key))
  if (unexpected) throw new TextLibraryIpcValidationError(`unexpected field '${unexpected}'.`)
  const missing = required.find((key) => !Object.hasOwn(record, key))
  if (missing) throw new TextLibraryIpcValidationError(`missing field '${missing}'.`)
  const explicitUndefined = optional.find((key) => Object.hasOwn(record, key) && record[key] === undefined)
  if (explicitUndefined) throw new TextLibraryIpcValidationError(`field '${explicitUndefined}' must not be undefined.`)
  return record
}

const text = (value: unknown, field: string, maximum: number, trim = true): string => {
  if (typeof value !== 'string') throw new TextLibraryIpcValidationError(`field '${field}' must be text.`)
  const normalized = trim ? value.trim() : value
  if (!normalized.trim() || normalized.length > maximum) {
    throw new TextLibraryIpcValidationError(`field '${field}' is invalid.`)
  }
  return normalized
}

const search = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > MAX_SEARCH_LENGTH) {
    throw new TextLibraryIpcValidationError("field 'search' is invalid.")
  }
  return value.trim()
}

const identifier = (value: unknown): string => text(value, 'id', MAX_IDENTIFIER_LENGTH)

const parseCreateRequest = (value: unknown): CreateTextLibraryItemRequest => {
  const request = exactRecord(value, ['title', 'content'], ['format'])
  assertRequestSize(value)
  if (request.format !== undefined && request.format !== 'text/plain' && request.format !== 'text/markdown') {
    throw new TextLibraryIpcValidationError("field 'format' is invalid.")
  }
  return {
    title: text(request.title, 'title', MAX_TITLE_LENGTH),
    content: text(request.content, 'content', MAX_CONTENT_LENGTH, false),
    ...(request.format !== undefined ? { format: request.format } : {}),
  }
}

const parseListRequest = (value: unknown): ListTextLibraryItemsRequest => {
  const request = exactRecord(value, [], ['search'])
  assertRequestSize(value)
  return request.search === undefined ? {} : { search: search(request.search) }
}

const parseGetRequest = (value: unknown): GetTextLibraryItemRequest => {
  const request = exactRecord(value, ['id'])
  assertRequestSize(value)
  return { id: identifier(request.id) }
}

const exportName = (value: unknown): string => {
  const name = text(value, 'name', MAX_EXPORT_NAME_LENGTH)
  const hasControlCharacter = [...name].some((character) => {
    const codePoint = character.codePointAt(0)
    return codePoint !== undefined && codePoint < 32
  })
  if (/[/\\<>:'|?*]/u.test(name) || hasControlCharacter || name === '.' || name === '..') {
    throw new TextLibraryIpcValidationError("field 'name' is invalid.")
  }
  return name
}

const parseExportRequest = (value: unknown): ExportTextDocumentRequest => {
  const request = exactRecord(value, ['name', 'content', 'format'])
  assertRequestSize(value)
  if (request.format !== 'text' && request.format !== 'markdown') {
    throw new TextLibraryIpcValidationError("field 'format' is invalid.")
  }
  return {
    name: exportName(request.name),
    content: text(request.content, 'content', MAX_CONTENT_LENGTH, false),
    format: request.format,
  }
}

const contentHash = (content: string): string => createHash('sha256').update(content, 'utf8').digest('hex')

const excerpt = (content: string): string => content.replaceAll(/\s+/gu, ' ').trim().slice(0, 480)

const summary = (item: TextLibraryItem): TextLibraryItemSummary => {
  const { content: _content, ...result } = item
  return result
}

const libraryItems = (items: unknown): TextLibraryItem[] => sanitizeTextLibraryItems(items)

const hasExpectedExtension = (filePath: string, extension: string): boolean =>
  extname(filePath).toLocaleLowerCase() === `.${extension}`

export const registerTextLibraryIpc = (
  registrar: TextLibraryIpcRegistrar,
  dependencies: TextLibraryIpcDependencies,
): void => {
  registrar.handle(TEXT_LIBRARY_IPC_CHANNELS.create, async (_event, ...args): Promise<CreateTextLibraryItemResult> => {
    assertArgs(args, 1)
    const request = parseCreateRequest(args[0])
    const hash = contentHash(request.content)
    const format = request.format ?? 'text/markdown'
    let result: CreateTextLibraryItemResult | undefined
    try {
      await dependencies.dataStore.transact((data) => {
        const items = libraryItems(data.textLibraryItems)
        const duplicate = items.find(
          (item) => item.contentHash === hash && item.content === request.content && item.format === format,
        )
        if (duplicate) {
          result = { item: summary(duplicate), duplicate: true }
          return data
        }
        const timestamp = dependencies.now()
        const item: TextLibraryItem = {
          id: dependencies.createId(),
          title: request.title,
          format: format as TextLibraryFormat,
          content: request.content,
          contentHash: hash,
          characterCount: request.content.length,
          byteCount: new TextEncoder().encode(request.content).byteLength,
          excerpt: excerpt(request.content),
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        result = { item: summary(item), duplicate: false }
        return { ...data, textLibraryItems: [...items, item] }
      })
      if (!result) throw new Error('text-library mutation did not return a result')
      return structuredClone(result)
    } catch {
      throw new TextLibraryIpcBoundaryError('CREATE_FAILED')
    }
  })

  registrar.handle(TEXT_LIBRARY_IPC_CHANNELS.list, async (_event, ...args): Promise<TextLibraryItemSummary[]> => {
    if (args.length > 1) throw new TextLibraryIpcValidationError('expected 0 or 1 argument(s).')
    const request = args.length === 0 ? {} : parseListRequest(args[0])
    try {
      const data = await dependencies.dataStore.readStrict()
      return structuredClone(listTextLibraryItems(libraryItems(data.textLibraryItems), request.search))
    } catch {
      throw new TextLibraryIpcBoundaryError('LIST_FAILED')
    }
  })

  registrar.handle(TEXT_LIBRARY_IPC_CHANNELS.get, async (_event, ...args): Promise<TextLibraryItemDto | undefined> => {
    assertArgs(args, 1)
    const request = parseGetRequest(args[0])
    try {
      const data = await dependencies.dataStore.readStrict()
      const item = getTextLibraryItem(libraryItems(data.textLibraryItems), request.id)
      return item ? structuredClone(item) : undefined
    } catch {
      throw new TextLibraryIpcBoundaryError('GET_FAILED')
    }
  })

  registrar.handle(TEXT_LIBRARY_IPC_CHANNELS.remove, async (_event, ...args): Promise<RemoveTextLibraryItemResult> => {
    assertArgs(args, 1)
    const request = parseGetRequest(args[0])
    let removed = false
    try {
      await dependencies.dataStore.transact((data) => {
        const items = libraryItems(data.textLibraryItems)
        const nextItems = items.filter((item) => item.id !== request.id)
        removed = nextItems.length !== items.length
        return removed ? { ...data, textLibraryItems: nextItems } : data
      })
      return { removed }
    } catch {
      throw new TextLibraryIpcBoundaryError('REMOVE_FAILED')
    }
  })

  registrar.handle(
    TEXT_LIBRARY_IPC_CHANNELS.exportDocument,
    async (_event, ...args): Promise<ExportTextDocumentResult> => {
      assertArgs(args, 1)
      const request = parseExportRequest(args[0])
      const extension = request.format === 'markdown' ? 'md' : 'txt'
      try {
        const selection = await dependencies.showSaveDialog({
          defaultPath: `${request.name}.${extension}`,
          filters: [{ name: request.format === 'markdown' ? 'Markdown' : 'Text', extensions: [extension] }],
        })
        if (selection.canceled || !selection.filePath) return { cancelled: true }
        if (!hasExpectedExtension(selection.filePath, extension)) {
          throw new TextLibraryIpcValidationError('selected file extension is invalid.')
        }
        if ((await dependencies.publishTextIfAbsent(selection.filePath, request.content)) === 'published') {
          return { cancelled: false }
        }
        if (!(await dependencies.confirmOverwrite(selection.filePath))) return { cancelled: true }
        await dependencies.writeText(selection.filePath, request.content)
        return { cancelled: false }
      } catch (error) {
        if (error instanceof TextLibraryIpcValidationError) throw error
        throw new TextLibraryIpcBoundaryError('EXPORT_FAILED')
      }
    },
  )
}

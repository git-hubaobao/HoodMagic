import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { CreativeApi, CreativeResponse } from '../../../../shared/creative/contracts'
import {
  canvasPlugins,
  type PluginBoard,
  type PluginCatalog,
  type PluginDocument,
  type PluginId,
  type PluginRequest,
} from '../../../../shared/plugins/catalog'

export type ToolboxProps = Readonly<{
  api: CreativeApi & Partial<Pick<import('../../../../shared/video').VideoToolApi, 'trashDirectorScene'|'trashStoryboardBook'|'animation'|'changeEditProjectState'|'listCanvasPlugins'|'applyCanvasCommand'|'getWorkflowForCanvasItem'>>
  onManagePlugins?: () => void
  localSessionId?: string
  language: 'zh' | 'en'
  onDirectory?: ((id: PluginId, boardId?: string) => void) | undefined
  onOpen: (document: PluginDocument) => void
  onOpenBoard?: ((boardId: string) => void) | undefined
  onBoardCreated?: () => void
  onBoard: (boardId: string, nodeId: string) => void
}>

const isPlugin = (value: unknown): value is PluginId => canvasPlugins.some(({ pluginId }) => value === pluginId)
const isId = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function isNamed(value: unknown): value is { id: string; title: string } {
  return (
    !!value &&
    typeof value === 'object' &&
    'id' in value &&
    isId(value.id) &&
    'title' in value &&
    typeof value.title === 'string'
  )
}

function isBoard(value: unknown): value is PluginBoard {
  return isNamed(value) && 'revision' in value && isRevision(value.revision)
}

function isDocument(value: unknown): value is PluginDocument {
  return (
    isBoard(value) &&
    'pluginId' in value &&
    isPlugin(value.pluginId) &&
    (!('boardId' in value) || isId(value.boardId)) &&
    (!('nodeId' in value) || isId(value.nodeId)) &&
    (!('graphRevision' in value) || isRevision(value.graphRevision)) &&
    'attachable' in value &&
    typeof value.attachable === 'boolean'
  )
}

function isCatalog(value: unknown): value is PluginCatalog {
  return (
    !!value &&
    typeof value === 'object' &&
    (!('project' in value) || value.project === undefined || isNamed(value.project)) &&
    (!('activeBoardId' in value) || isId(value.activeBoardId)) &&
    'available' in value &&
    Array.isArray(value.available) &&
    value.available.every(isPlugin) &&
    'documents' in value &&
    Array.isArray(value.documents) &&
    value.documents.every(isDocument) &&
    'boards' in value &&
    Array.isArray(value.boards) &&
    value.boards.every(isBoard)
  )
}

type Failure = { request: PluginRequest; error?: CreativeResponse['error'] }

export function useToolbox({ api, localSessionId, onOpen, onBoard, onBoardCreated }: ToolboxProps) {
  const [catalog, setCatalog] = useState<PluginCatalog>()
  const [pending, setPending] = useState<PluginRequest>()
  const [failure, setFailure] = useState<Failure>()
  const current = useRef<PluginRequest | null>(null)

  // A request belongs to one mounted Main profile. Never replay a write to recover a missing receipt.
  const run = useCallback(
    async (request: PluginRequest, accept: (result: unknown) => boolean) => {
      if (current.current) return
      current.current = request
      setPending(request)
      setFailure(undefined)
      try {
        const response = await api.creative(localSessionId ? { ...request, localSessionId } : request)
        if (current.current !== request) return
        if (response.error || !accept(response.result)) setFailure({ request, error: response.error })
      } catch {
        if (current.current === request) setFailure({ request })
      } finally {
        if (current.current === request) {
          current.current = null
          setPending(undefined)
        }
      }
    },
    [api, localSessionId],
  )

  const refresh = useCallback(
    () =>
      run({ type: 'canvasPlugin', action: 'list' }, (result) => {
        if (!isCatalog(result)) return false
        setCatalog(result)
        return true
      }),
    [run],
  )

  useLayoutEffect(() => {
    setCatalog(undefined)
    void refresh()
    return () => {
      current.current = null
    }
  }, [refresh])

  function open(request: Extract<PluginRequest, { action: 'read' | 'create' }>) {
    if (!catalog?.available.includes(request.pluginId)) return
    void run(request, (result) => {
      if (
        !isDocument(result) ||
        result.pluginId !== request.pluginId ||
        (request.action === 'create' && request.boardId && (result.boardId !== request.boardId || result.attachable)) ||
        (request.action === 'read' && result.id !== request.id)
      )
        return false
      const matches = (doc: PluginDocument) => doc.pluginId === result.pluginId && doc.id === result.id
      const documents = catalog.documents.some(matches)
        ? catalog.documents.map((doc) => (matches(doc) ? result : doc))
        : [result, ...catalog.documents]
      const revision = result.graphRevision
      const boards = revision === undefined ? catalog.boards : catalog.boards.map(board =>
        board.id === result.boardId ? { ...board, revision } : board)
      setCatalog({ ...catalog, boards, documents })
      onOpen(result)
      return true
    })
  }

  function attach(doc: PluginDocument, board: PluginBoard | undefined) {
    if (!board || doc.boardId || !doc.attachable || !catalog?.available.includes(doc.pluginId)) return
    void run(
      {
        type: 'canvasPlugin',
        action: 'attach',
        pluginId: doc.pluginId,
        id: doc.id,
        expectedRevision: doc.revision,
        boardId: board.id,
        expectedGraphRevision: board.revision,
        operationId: crypto.randomUUID(),
      },
      (result) => {
        if (
          !result ||
          typeof result !== 'object' ||
          !('nodeId' in result) ||
          !isId(result.nodeId) ||
          !('graphRevision' in result)
        )
          return false
        const revision = result.graphRevision
        if (!isRevision(revision) || ('workspaceItemId' in result && result.workspaceItemId !== board.id)) return false
        const nodeId = result.nodeId
        setCatalog({
          ...catalog,
          documents: catalog.project ? catalog.documents.map(item => item.id === doc.id && item.pluginId === doc.pluginId
            ? { ...item, boardId: board.id, nodeId, attachable: false } : item) : catalog.documents,
          boards: catalog.boards.map((item) => (item.id === board.id ? { ...item, revision } : item)),
        })
        onBoard(board.id, result.nodeId)
        return true
      },
    )
  }

  function createBoard(title: string, select: (id: string) => void) {
    if (!catalog?.project) return
    void run({type: 'canvasPlugin', action: 'createBoard', title, operationId: crypto.randomUUID()}, result => {
      if (!result || typeof result !== 'object' || !('board' in result) || !isBoard(result.board)) return false
      const {board} = result
      if (catalog.boards.some(item => item.id === board.id)) return false
      setCatalog({...catalog, activeBoardId: board.id, boards: [...catalog.boards, board]})
      select(board.id)
      onBoardCreated?.()
      return true
    })
  }

  return { catalog, pending, failure, refresh, open, attach, createBoard }
}

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type ComponentType, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { getCopy } from '../i18n'

type SubmitTextInputDialogValue = (
  options: Readonly<{
    value: string
    initialValue: string
    onSubmit: (value: string) => Promise<void>
    onClose: () => void
  }>,
) => Promise<boolean>

type TextInputDialogProps = Readonly<{
  open: boolean
  title: string
  label: string
  initialValue: string
  submitLabel: string
  cancelLabel: string
  errorMessage: string
  onSubmit: (value: string) => Promise<void>
  onClose: () => void
}>

type WorkspaceDialogRequest =
  | Readonly<{ kind: 'create-folder' }>
  | Readonly<{ kind: 'rename-folder'; folderId: string; initialValue: string }>
  | Readonly<{
      kind: 'rename-item'
      itemId: string
      itemKind: 'chat' | 'canvas'
      initialValue: string
    }>

type SubmitWorkspaceTextDialog = (
  request: WorkspaceDialogRequest,
  value: string,
  callbacks: Readonly<{
    onCreateFolder: (name: string) => Promise<void>
    onRenameFolder: (folderId: string, name: string) => Promise<void>
    onRenameItem: (itemId: string, title: string) => Promise<void>
  }>,
) => Promise<void>

type ExecuteAssetRename = (
  options: Readonly<{
    assetId: string
    name: string
    rename: (assetId: string, name: string) => Promise<void>
    refresh: () => Promise<void>
    reload: () => Promise<void>
    toast: () => void
  }>,
) => Promise<void>

const dialogUrl = new URL('./TextInputDialog.tsx', import.meta.url)

const loadDialogModule = async (): Promise<{
  TextInputDialog?: ComponentType<TextInputDialogProps>
  submitTextInputDialogValue?: SubmitTextInputDialogValue
}> => {
  if (!existsSync(dialogUrl)) return {}
  return import('./TextInputDialog') as Promise<{
    TextInputDialog?: ComponentType<TextInputDialogProps>
    submitTextInputDialogValue?: SubmitTextInputDialogValue
  }>
}

const loadWorkspaceSubmit = async (): Promise<SubmitWorkspaceTextDialog | undefined> => {
  const module = (await import('./workspace/WorkspaceSidebar')) as {
    submitWorkspaceTextDialog?: SubmitWorkspaceTextDialog
  }
  return module.submitWorkspaceTextDialog
}

const loadExecuteAssetRename = async (): Promise<ExecuteAssetRename | undefined> => {
  const module = (await import('../views/AssetLibraryView')) as {
    executeAssetRename?: ExecuteAssetRename
  }
  return module.executeAssetRename
}

const rendererRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const productionRendererSources = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return productionRendererSources(path)
    if (!entry.name.includes('.test.') && (extname(entry.name) === '.ts' || extname(entry.name) === '.tsx')) {
      return [path]
    }
    return []
  })

const workspaceSource = [
  './workspace/WorkspaceSidebar.tsx',
  './workspace/useWorkspaceSidebarController.ts',
  './workspace/workspaceSidebarActions.ts',
  './workspace/WorkspaceSidebarDialog.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/gu, '\n'))
  .join('\n')
const appSource = ['../App.tsx', '../app/AppActions.ts']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/gu, '\n'))
  .join('\n')
const assetsSource = ['../views/AssetLibraryView.tsx', '../features/library/WorkbenchLibraryView.tsx', '../features/library/LibraryMutationDialog.tsx', '../views/assetLibraryActions.ts']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/gu, '\n'))
  .join('\n')
const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
const designSystem = readFileSync(new URL('../app-design-system.css', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
const dialogSource = existsSync(dialogUrl) ? readFileSync(dialogUrl, 'utf8').replace(/\r\n/gu, '\n') : ''

describe('TextInputDialog', () => {
  it('uses the shared raised shell without a resting outline', () => {
    expect(designSystem).toContain('.workspace-dialog,\n.text-input-dialog {\n  border: 0;')
    expect(designSystem).toContain('box-shadow: var(--shadow-modal);')
  })
  it('trims a value and closes only after a successful asynchronous submit', async () => {
    const { submitTextInputDialogValue: submit } = await loadDialogModule()
    expect(submit).toBeTypeOf('function')
    if (!submit) return
    const order: string[] = []
    const onSubmit = vi.fn(async (value: string) => {
      order.push(`submit:${value}`)
    })
    const onClose = vi.fn(() => order.push('close'))

    await expect(submit({ value: '  Launch  ', initialValue: '', onSubmit, onClose })).resolves.toBe(true)

    expect(onSubmit).toHaveBeenCalledWith('Launch')
    expect(order).toEqual(['submit:Launch', 'close'])
  })

  it('protects empty input without submitting or closing', async () => {
    const { submitTextInputDialogValue: submit } = await loadDialogModule()
    expect(submit).toBeTypeOf('function')
    if (!submit) return
    const onSubmit = vi.fn(async () => undefined)
    const onClose = vi.fn()

    await expect(submit({ value: '  ', initialValue: '', onSubmit, onClose })).resolves.toBe(false)

    expect(onSubmit).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the dialog open when asynchronous submit rejects', async () => {
    const { submitTextInputDialogValue: submit } = await loadDialogModule()
    expect(submit).toBeTypeOf('function')
    if (!submit) return
    const onClose = vi.fn()

    await expect(
      submit({
        value: 'Updated',
        initialValue: 'Original',
        onSubmit: async () => Promise.reject(new Error('IPC failed')),
        onClose,
      }),
    ).rejects.toThrow('IPC failed')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('renders an accessible single-line form with initial value and shared modal focus', async () => {
    const { TextInputDialog } = await loadDialogModule()
    expect(TextInputDialog).toBeTypeOf('function')
    if (!TextInputDialog) return
    const markup = renderToStaticMarkup(
      createElement(TextInputDialog, {
        open: true,
        title: 'Rename Canvas',
        label: 'Task name',
        initialValue: 'Launch Canvas',
        submitLabel: 'Save',
        cancelLabel: 'Cancel',
        errorMessage: 'Canvas rename failed.',
        onSubmit: async () => undefined,
        onClose: () => undefined,
      }),
    )

    expect(markup).toContain('role="dialog"')
    expect(markup).toContain('Rename Canvas')
    expect(markup).toContain('Task name')
    expect(markup).toContain('value="Launch Canvas"')
    expect(markup).toContain('type="text"')
    expect(markup).toContain('Save')
    expect(markup).toContain('Cancel')
    expect(dialogSource).toContain('<ModalSurface')
    expect(dialogSource).toContain('initialFocusRef={inputRef}')
    expect(dialogSource).toContain('openerRef ? { openerRef }')
    expect(dialogSource).toContain('<form')
    expect(dialogSource).toContain('onSubmit={handleSubmit}')
    expect(dialogSource).not.toMatch(/createVideoTask|runWorkflowNode/u)
  })

  it('keeps localized rejection feedback inside the modal and refocuses the input', () => {
    expect(dialogSource).toMatch(/errorMessage\s*:\s*string/u)
    expect(dialogSource).toMatch(/setSubmissionError\(\s*errorMessage\s*\)/u)
    expect(dialogSource).toMatch(/inputRef\.current\?\.focus\(\s*\{\s*preventScroll\s*:\s*true\s*\}\s*\)/u)
    expect(dialogSource).toMatch(/role\s*=\s*['"]alert['"]/u)
    expect(dialogSource).toMatch(/aria-describedby\s*=\s*\{\s*submissionError\s*\?\s*errorId\s*:\s*undefined\s*\}/u)
    expect(dialogSource).toMatch(/id\s*=\s*\{\s*errorId\s*\}/u)
  })

  it('keeps an input focus target and guards every dismissal path while submitting', () => {
    const textInputTag = dialogSource.match(/<input\b[\s\S]*?\/>/u)?.[0] ?? ''

    expect(dialogSource).toMatch(/aria-busy\s*=\s*\{\s*submitting\s*\?\s*['"]true['"]\s*:\s*undefined\s*\}/u)
    expect(textInputTag).toMatch(/readOnly\s*=\s*\{\s*submitting\s*\}/u)
    expect(textInputTag).not.toMatch(/disabled\s*=/u)
    expect(dialogSource).toMatch(/const\s+submittingRef\s*=\s*useRef\(\s*false\s*\)/u)
    expect(dialogSource).toMatch(
      /const\s+requestClose\s*=\s*\(\s*\)\s*:\s*void\s*=>\s*\{[\s\S]*?if\s*\(\s*submittingRef\.current\s*\)\s*return\b[\s;]*[\s\S]*?onClose\(\)[\s;]*[\s\S]*?\}/u,
    )
    expect(dialogSource).toMatch(
      /if\s*\(\s*submittingRef\.current\s*\)\s*return\b[\s;]*[\s\S]*?submittingRef\.current\s*=\s*true[\s;]*[\s\S]*?finally\s*\{[\s\S]*?submittingRef\.current\s*=\s*false/u,
    )
    expect(dialogSource).toContain('onClose={requestClose}')
    expect(dialogSource).toContain('onClick={requestClose}')
  })
})

describe('production text-dialog CRUD wiring', () => {
  it.each([
    ['create Folder', { kind: 'create-folder' } as const, ['create', 'Name']],
    [
      'rename Folder',
      { kind: 'rename-folder', folderId: 'folder-a', initialValue: 'Old' } as const,
      ['rename-folder', 'folder-a', 'Name'],
    ],
    [
      'rename Chat',
      {
        kind: 'rename-item',
        itemId: 'chat-a',
        itemKind: 'chat',
        initialValue: 'Old',
      } as const,
      ['rename-item', 'chat-a', 'Name'],
    ],
    [
      'rename Canvas',
      {
        kind: 'rename-item',
        itemId: 'canvas-a',
        itemKind: 'canvas',
        initialValue: 'Old',
      } as const,
      ['rename-item', 'canvas-a', 'Name'],
    ],
  ] as const)('routes %s to its exact callback', async (_label, request, expected) => {
    const submit = await loadWorkspaceSubmit()
    expect(submit).toBeTypeOf('function')
    if (!submit) return
    const calls: string[][] = []

    await submit(request, 'Name', {
      onCreateFolder: async (name) => {
        calls.push(['create', name])
      },
      onRenameFolder: async (folderId, name) => {
        calls.push(['rename-folder', folderId, name])
      },
      onRenameItem: async (itemId, title) => {
        calls.push(['rename-item', itemId, title])
      },
    })

    expect(calls).toEqual([expected])
  })

  it('routes Asset rename through the async callback and refresh sequence', async () => {
    const execute = await loadExecuteAssetRename()
    expect(execute).toBeTypeOf('function')
    if (!execute) return
    const order: string[] = []

    await execute({
      assetId: 'asset-a',
      name: 'New asset name',
      rename: async (assetId, name) => {
        order.push(`rename:${assetId}:${name}`)
      },
      refresh: async () => {
        order.push('refresh')
      },
      reload: async () => {
        order.push('reload')
      },
      toast: () => order.push('toast'),
    })

    expect(order).toEqual(['rename:asset-a:New asset name', 'refresh', 'reload', 'toast'])
  })

  it('contains zero window.prompt calls in production Renderer sources', () => {
    const offenders = productionRendererSources(rendererRoot).flatMap((path) => {
      const matches = readFileSync(path, 'utf8').replace(/\r\n/gu, '\n').match(/window\.prompt\s*\(/gu)
      return matches ? [`${path}:${matches.length}`] : []
    })
    expect(offenders).toEqual([])
    expect(workspaceSource).toContain('<TextInputDialog')
    expect(assetsSource).toContain('<LibraryMutationDialog')
    expect(`${workspaceSource}\n${assetsSource}`).not.toMatch(/createVideoTask|runWorkflowNode/u)
  })

  it('keeps delete confirmation semantics unchanged', () => {
    expect(workspaceSource.match(/window\.confirm\(/gu)).toHaveLength(2)
    expect(assetsSource.match(/window\.confirm\(/gu)).toHaveLength(2)
    expect(workspaceSource).toContain('copy.confirmDeleteFolder')
    expect(workspaceSource).toContain('copy.confirmDeleteItem')
    expect(assetsSource).toContain('t.confirmDeleteAsset')
  })

  it('propagates Workspace create and rename failures back to the dialog', () => {
    for (const callbackName of ['createFolder', 'renameFolder', 'renameWorkspaceItem']) {
      const start = appSource.indexOf(`const ${callbackName}`)
      expect(start).toBeGreaterThan(-1)
      const end = appSource.indexOf('\n\tconst ', start + 1)
      const section = appSource.slice(start, end === -1 ? undefined : end)
      expect(section).toMatch(/catch \([^)]*\)[\s\S]*?throw /u)
    }
  })

  it('provides typed zh/en titles and token-based responsive dialog styles', () => {
    const zh = getCopy('zh')
    const en = getCopy('en')
    expect(zh.workspace.renameChat).toBeTruthy()
    expect(zh.workspace.renameCanvas).toBeTruthy()
    expect(zh.assets.renameAssetTitle).toBeTruthy()
    expect(en.workspace.renameChat).toBe('Rename Chat')
    expect(en.workspace.renameCanvas).toBe('Rename Canvas')
    expect(en.assets.renameAssetTitle).toBe('Rename asset')
    expect(styles).toContain('.text-input-dialog')
    expect(styles).toMatch(
      /\.text-input-dialog\s*\{[\s\S]*?width:\s*min\([^;]+100vw[\s\S]*?max-height:[^;]+100vh[\s\S]*?background:\s*var\(--surface-overlay\)/u,
    )
    expect(styles).toContain('html[data-theme="light"]')
  })

  it('passes localized action-specific failure copy into every text dialog', () => {
    expect(workspaceSource).toContain('errorMessage={')
    expect(workspaceSource).toContain('copy.errors.createFolder')
    expect(workspaceSource).toContain('copy.errors.renameFolder')
    expect(workspaceSource).toContain('copy.errors.renameItem')
    expect(assetsSource).toContain('setError(libraryError(failure, language))')
  })
})

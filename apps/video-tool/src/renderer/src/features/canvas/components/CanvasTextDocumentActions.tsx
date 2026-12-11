import type { WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { BookOpen, FileCode2, LoaderCircle } from 'lucide-react'
import type { JSX } from 'react'
import { useState } from 'react'

import { rendererErrorMessage } from '../../../i18n'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import type { VideoToolApi } from '../../../../../shared/video'

type TextDocumentAction = 'library' | 'markdown'

export const CanvasTextDocumentActions = ({
  api,
  documentText,
  language,
  mutationsDisabled,
  node,
  onError,
  onTextLibraryChanged,
  onToast,
}: Readonly<{
  api: Pick<VideoToolApi, 'createTextLibraryItem' | 'exportTextDocument'>
  documentText: string
  language: 'en' | 'zh'
  mutationsDisabled: boolean
  node: Readonly<{ id: string; type: 'text_generation'; data: WorkflowTextGenerationNode['data'] }>
  onError: (message: string) => void
  onTextLibraryChanged: () => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
}>): JSX.Element => {
  const [pendingAction, setPendingAction] = useState<TextDocumentAction>()
  const disabled = mutationsDisabled || !documentText.trim() || Boolean(pendingAction)
  const displayLabel = canvasNodeDisplayLabel(node, language)
  const label =
    language === 'zh'
      ? {
          exporting: '\u5bfc\u51fa\u4e2d\u2026',
          save: '\u4fdd\u5b58\u4e2d\u2026',
          library: '\u4fdd\u5b58\u5230\u6587\u6848\u7d20\u6750\u5e93',
          saved: '\u5df2\u4fdd\u5b58\u5230\u6587\u6848\u7d20\u6750\u5e93',
          duplicate: '\u6587\u6848\u5df2\u5728\u7d20\u6750\u5e93\u4e2d',
          exported: '\u6587\u6848\u5df2\u5bfc\u51fa',
        }
      : {
          exporting: 'Exporting…',
          save: 'Saving…',
          library: 'Save to library',
          saved: 'Saved to text library',
          duplicate: 'Text already exists in the library',
          exported: 'Text exported',
        }
  const run = (action: TextDocumentAction): void => {
    if (disabled) return
    setPendingAction(action)
    void (async () => {
      try {
        if (action === 'library') {
          const result = await api.createTextLibraryItem({
            title: displayLabel,
            content: documentText,
            format: 'text/markdown',
          })
          await onTextLibraryChanged()
          onToast(result.duplicate ? label.duplicate : label.saved, undefined, 'success')
        } else {
          const result = await api.exportTextDocument({
            name: displayLabel,
            content: documentText,
            format: 'markdown',
          })
          if (!result.cancelled) onToast(label.exported, undefined, 'success')
        }
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'canvas.operation'))
      } finally {
        setPendingAction(undefined)
      }
    })()
  }

  const exportMarkdownLabel = language === 'zh' ? '\u5bfc\u51fa Markdown' : 'Export Markdown'
  return (
    <section
      aria-busy={Boolean(pendingAction)}
      aria-label={language === 'zh' ? '\u6587\u6848\u64cd\u4f5c' : 'Text document actions'}
      className={'canvas-node-composer__text-actions'}
    >
      <button
        aria-label={pendingAction === 'library' ? label.save : label.library}
        data-text-document-action={'library'}
        disabled={disabled}
        onClick={() => run('library')}
        title={pendingAction === 'library' ? label.save : label.library}
        type={'button'}
      >
        {pendingAction === 'library' ? (
          <LoaderCircle aria-hidden={true} size={14} />
        ) : (
          <BookOpen aria-hidden={true} size={14} />
        )}
      </button>
      <button
        aria-label={pendingAction === 'markdown' ? label.exporting : exportMarkdownLabel}
        data-text-document-action={'markdown'}
        disabled={disabled}
        onClick={() => run('markdown')}
        title={pendingAction === 'markdown' ? label.exporting : exportMarkdownLabel}
        type={'button'}
      >
        {pendingAction === 'markdown' ? (
          <LoaderCircle aria-hidden={true} size={14} />
        ) : (
          <FileCode2 aria-hidden={true} size={14} />
        )}
      </button>
    </section>
  )
}

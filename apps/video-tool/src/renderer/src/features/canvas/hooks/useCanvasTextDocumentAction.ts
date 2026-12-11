import { useCallback } from 'react'

import { rendererErrorMessage } from '../../../i18n'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'

type CanvasTextDocumentAction = Readonly<{
  action: 'library' | 'markdown' | 'text'
  content: string
  title: string
}>

export const useCanvasTextDocumentAction = ({
  api,
  language,
  onError,
  onToast,
  refreshTextLibraryItems,
}: Readonly<{
  api: CanvasSurfaceProps['api']
  language: 'zh' | 'en'
  onError: CanvasSurfaceProps['onError']
  onToast: CanvasSurfaceProps['onToast']
  refreshTextLibraryItems: () => Promise<void>
}>) =>
  useCallback(
    async ({ action, content, title }: CanvasTextDocumentAction) => {
      try {
        if (action === 'library') {
          const result = await api.createTextLibraryItem({ content, format: 'text/markdown', title })
          await refreshTextLibraryItems()
          onToast(
            result.duplicate
              ? language === 'zh'
                ? '文案已在素材库中'
                : 'Text already exists in the library'
              : language === 'zh'
                ? '已保存到文案素材库'
                : 'Saved to text library', undefined, 'success',
          )
          return
        }
        const result = await api.exportTextDocument({
          content,
          format: action === 'markdown' ? 'markdown' : 'text',
          name: title,
        })
        if (!result.cancelled) onToast(language === 'zh' ? '文案已导出' : 'Text exported', undefined, 'success')
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'canvas.operation'))
        throw error
      }
    },
    [api, language, onError, onToast, refreshTextLibraryItems],
  )

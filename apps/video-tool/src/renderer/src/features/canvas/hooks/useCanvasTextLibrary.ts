import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { RefObject } from 'react'
import { useCallback, useEffect, useState } from 'react'

import type { TextLibraryItemSummary, VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'

export const useCanvasTextLibrary = ({
  api,
  languageRef,
  onError,
}: Readonly<{
  api: Pick<VideoToolApi, 'listTextLibraryItems'>
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
}>) => {
  const [textLibraryItems, setTextLibraryItems] = useState<readonly TextLibraryItemSummary[]>([])
  const refreshTextLibraryItems = useCallback(async (): Promise<void> => {
    setTextLibraryItems(await api.listTextLibraryItems())
  }, [api])

  useEffect(() => {
    void refreshTextLibraryItems().catch((error) =>
      onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation')),
    )
  }, [languageRef, onError, refreshTextLibraryItems])

  return { refreshTextLibraryItems, textLibraryItems }
}

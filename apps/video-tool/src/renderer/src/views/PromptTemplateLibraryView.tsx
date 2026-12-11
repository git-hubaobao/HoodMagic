import type { AssetItem } from '@hoodmagic/video-core'
import type { JSX, RefObject } from 'react'
import type { VideoToolApi } from '../../../shared/video'
import { ModalSurface } from '../components/ModalSurface'
import { PromptTemplateLibraryContent } from './PromptTemplateLibraryContent'
import { PromptTemplateLibraryModals } from './PromptTemplateLibraryModals'
import type {
  PromptTemplateApplication,
  PromptTemplateApplyResult,
  PromptTemplateApplyTarget,
} from './promptTemplateLibraryOperations'
import { usePromptTemplateLibraryController } from './usePromptTemplateLibraryController'

export type PromptTemplateLibraryViewProps = Readonly<{
  api: VideoToolApi
  assets?: readonly AssetItem[]
  language: 'zh' | 'en'
  mode: 'page' | 'dialog'
  target?: PromptTemplateApplyTarget
  onApply?: (application: PromptTemplateApplication) => PromptTemplateApplyResult | Promise<PromptTemplateApplyResult>
  onClose?: () => void
  openerRef?: RefObject<HTMLElement | null>
}>

export function PromptTemplateLibraryView({
  api,
  assets = [],
  language,
  mode,
  target,
  onApply,
  onClose,
  openerRef,
}: PromptTemplateLibraryViewProps): JSX.Element {
  const controller = usePromptTemplateLibraryController({
    api,
    language,
    ...(target ? { target } : {}),
    ...(onApply ? { onApply } : {}),
  })
  const content = (
    <PromptTemplateLibraryContent
      assets={assets}
      controller={controller}
      mode={mode}
      {...(onClose ? { onClose } : {})}
    />
  )
  const modals = <PromptTemplateLibraryModals assets={assets} controller={controller} language={language} />
  if (mode === 'page')
    return (
      <>
        {content}
        {modals}
      </>
    )
  return (
    <>
      <ModalSurface
        backdropClassName="prompt-template-library-backdrop"
        initialFocusRef={controller.searchRef}
        labelledBy="prompt-template-dialog-title"
        onClose={onClose ?? (() => undefined)}
        open
        {...(openerRef ? { openerRef } : {})}
        surfaceClassName="prompt-template-library-dialog"
        dismissOnBackdrop
      >
        <div className="prompt-template-library-dialog-scroll">{content}</div>
      </ModalSurface>
      {modals}
    </>
  )
}

export type {
  PromptTemplateApplication,
  PromptTemplateApplyField,
  PromptTemplateApplyNotice,
  PromptTemplateApplyResult,
  PromptTemplateApplySkipReason,
  PromptTemplateApplyTarget,
  PromptTemplateOpenRequest,
} from './promptTemplateLibraryOperations'
export {
  buildPromptTemplateApplyResult,
  loadPromptTemplateLibrary,
  reconcilePromptTemplateCategorySelection,
  templateOperationNotices,
} from './promptTemplateLibraryOperations'

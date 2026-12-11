import { Search, UploadCloud, X } from 'lucide-react'
import { type JSX, useId, useRef } from 'react'
import { ModalSurface } from '../../components/ModalSurface'
import { assetTypeLabel, getCopy } from '../../i18n'
import type { GenerateViewController } from './useGenerateViewController'

export function AssetReferenceDialog({ controller }: Readonly<{ controller: GenerateViewController }>): JSX.Element {
  const titleId = useId()
  const localSelection = useRef<ReturnType<GenerateViewController['captureVideoReferenceSelection']> | undefined>(
    undefined,
  )
  const {
    mentionInitialFocusRef,
    closeReferenceDialog,
    mentionOpen,
    mentionDialogTriggerRef,
    text,
    language,
    mentionTab,
    setMentionTab,
    setAssetSearch,
    assetSearch,
    referenceAssets,
    addAsset,
    uploadingLocal,
    uploadFilesToAssetLibrary,
    localAssetInputRef,
  } = controller

  const isFrame = ['first_frame', 'last_frame', 'first_last_frame'].includes(controller.videoGenerationMode)
  const frameRole = controller.frameSelectionRef.current.role
  const shownAssets = isFrame ? referenceAssets.filter((asset) => asset.assetType === 'Image') : referenceAssets
  return (
    <ModalSurface
      backdropClassName="asset-reference-backdrop"
      initialFocusRef={mentionInitialFocusRef}
      labelledBy={titleId}
      onClose={closeReferenceDialog}
      open={mentionOpen}
      openerRef={mentionDialogTriggerRef}
      surfaceClassName="asset-reference-popover"
    >
      <header className="asset-reference-header">
        <strong id={titleId}>{text.references}</strong>
        <button
          aria-label={getCopy(language).common.close}
          className="icon-button"
          onClick={closeReferenceDialog}
          title={getCopy(language).common.close}
          type="button"
        >
          <X size={14} />
        </button>
      </header>
      <div
        className="asset-reference-toolbar"
        onFocusCapture={(event) => event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
      >
        {isFrame ? (
          <fieldset aria-label={language === 'zh' ? '目标帧' : 'Target frame'} className="asset-reference-tabs">
            {(['first_frame', 'last_frame'] as const)
              .filter(
                (role) =>
                  controller.videoGenerationMode === 'first_last_frame' || controller.videoGenerationMode === role,
              )
              .map((role) => (
                <button
                  type="button"
                  key={role}
                  aria-pressed={frameRole === role}
                  onClick={() => controller.selectFrameTarget(role)}
                >
                  <span className="selection-label">{role === 'first_frame'
                    ? language === 'zh'
                      ? '首帧'
                      : 'First frame'
                    : language === 'zh'
                      ? '尾帧'
                      : 'Last frame'}</span>
                </button>
              ))}
          </fieldset>
        ) : null}
        <fieldset aria-label={language === 'zh' ? '素材来源' : 'Material source'} className="asset-reference-tabs">
          <button
            aria-pressed={mentionTab === 'library'}
            onClick={() => setMentionTab('library')}
            ref={mentionInitialFocusRef}
            type="button"
          >
            <span className="selection-label">{text.assetLibrary}</span>
          </button>
          <button aria-pressed={mentionTab === 'local'} onClick={() => setMentionTab('local')} type="button">
            <span className="selection-label">{text.localFiles}</span>
          </button>
        </fieldset>
      </div>
      {mentionTab === 'library' ? (
        <>
          <div className="mention-search-box">
            <Search size={14} />
            <input
              onChange={(event) => setAssetSearch(event.target.value)}
              placeholder={text.searchAssets}
              value={assetSearch}
            />
          </div>
          <div className="asset-reference-grid">
            {shownAssets.length === 0 ? (
              <div className="mention-empty">{text.emptyLibrary}</div>
            ) : (
              shownAssets.map((asset) => (
                <button
                  className="asset-reference-card"
                  key={asset.id}
                  disabled={isFrame && !frameRole}
                  onClick={() => addAsset(asset)}
                  title={asset.assetUrl}
                  type="button"
                >
                  {asset.assetType === 'Image' && asset.url ? (
                    <img alt={asset.name} src={asset.url} />
                  ) : (
                    <span>{assetTypeLabel(asset.assetType, language)}</span>
                  )}
                  <strong>{asset.name}</strong>
                  <small>{assetTypeLabel(asset.assetType, language)}</small>
                </button>
              ))
            )}
          </div>
        </>
      ) : (
        <>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: this is a pointer drag-and-drop target paired with a keyboard-accessible file button. */}
          <div
            className={uploadingLocal ? 'asset-reference-drop is-uploading' : 'asset-reference-drop'}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault()
              event.stopPropagation()
              void uploadFilesToAssetLibrary(Array.from(event.dataTransfer.files))
            }}
          >
            <UploadCloud size={22} />
            <strong>{uploadingLocal ? text.uploading : text.dropLocal}</strong>
            <span>{text.localUploadDescription}</span>
            <button
              className="primary-button"
              disabled={uploadingLocal || (isFrame && !frameRole)}
              onClick={() => {
                localSelection.current = controller.captureVideoReferenceSelection()
                localAssetInputRef.current?.click()
              }}
              type="button"
            ><span className="action-label">
              {text.chooseLocal}
            </span></button>
            <input
              hidden
              multiple={!isFrame}
              accept={isFrame ? 'image/*' : undefined}
              onChange={(event) => {
                void uploadFilesToAssetLibrary(Array.from(event.currentTarget.files ?? []), localSelection.current)
                localSelection.current = undefined
                event.currentTarget.value = ''
              }}
              ref={localAssetInputRef}
              type="file"
            />
          </div>
        </>
      )}
    </ModalSurface>
  )
}

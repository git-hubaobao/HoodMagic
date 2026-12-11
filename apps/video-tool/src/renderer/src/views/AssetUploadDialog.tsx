import type { AssetType } from '@hoodmagic/video-core'
import { UploadCloud, X } from 'lucide-react'
import type { JSX } from 'react'

import { ModalSurface } from '../components/ModalSurface'
import { SelectMenu } from '../components/SelectMenu'
import { assetStatusLabel, assetTypeLabel, formatMessage, getCopy, rendererErrorMessage } from '../i18n'
import { assetTypes } from './assetLibraryOperations'
import type { AssetLibraryController } from './useAssetLibraryController'

export function AssetUploadDialog({ controller }: Readonly<{ controller: AssetLibraryController }>): JSX.Element {
  const { language, onCopy, t, libraryCopy, state, actions, uploadStatusText } = controller
  const {
    uploadDialog,
    libraryKind,
    uploadableGroups,
    selectedUploadGroupId,
    busy,
    localAssetName,
    localAssetType,
    dragActive,
    localUploadResult,
  } = state
  return (
    <ModalSurface
      backdropClassName="asset-upload-modal-backdrop"
      initialFocusRef={state.uploadInitialFocusRef}
      labelledBy="asset-upload-dialog-title"
      onClose={actions.closeUploadDialog}
      open={Boolean(uploadDialog)}
      openerRef={state.uploadDialogTriggerRef}
      surfaceClassName="asset-upload-modal"
    >
      {uploadDialog ? (
        <>
          <header>
            <div>
              {/* biome-ignore lint/correctness/useUniqueElementIds: The view owns one upload dialog with a stable aria contract. */}
              <strong id="asset-upload-dialog-title">
                {language === 'zh' ? '上传' : 'Upload'}
              </strong>
            </div>
            <button
              aria-label={getCopy(language).common.close}
              className="icon-button"
              onClick={actions.closeUploadDialog}
              ref={state.uploadInitialFocusRef}
              title={getCopy(language).common.close}
              type="button"
            >
              <X size={16} />
            </button>
          </header>
          {uploadStatusText ? <div className="upload-status-line">{uploadStatusText}</div> : null}
          {libraryKind === 'virtual_human' || uploadableGroups.length > 0 ? (
            <div className="field">
              <span>{t.groupHeading}</span>
              <SelectMenu
                onChange={(value) => state.setSelectedUploadGroupId(value ? Number(value) : undefined)}
                options={[
                  {
                    value: '',
                    label: libraryKind === 'virtual_human' ? t.firstCreateGroup : libraryCopy.ungrouped,
                    disabled: libraryKind === 'virtual_human',
                  },
                  ...uploadableGroups.map((group) => ({ value: String(group.id), label: group.name })),
                ]}
                value={selectedUploadGroupId ? String(selectedUploadGroupId) : ''}
              />
            </div>
          ) : null}
          {(
            <>
              <div className="asset-modal-row">
                <label className="field">
                  <span>{t.name}</span>
                  <input
                    onChange={(event) => state.setLocalAssetName(event.target.value)}
                    placeholder={t.blankUsesFilename}
                    value={localAssetName}
                  />
                </label>
                <div className="field">
                  <span>{t.defaultType}</span>
                  <SelectMenu
                    onChange={(value) => state.setLocalAssetType(value as AssetType)}
                    options={assetTypes.map((type) => ({ value: type, label: assetTypeLabel(type, language) }))}
                    value={localAssetType}
                  />
                </div>
              </div>
              <input
                accept="image/*,video/*,audio/*"
                multiple
                onChange={(event) => void actions.run(() => actions.uploadFiles(Array.from(event.target.files ?? [])))}
                ref={state.fileInputRef}
                type="file"
                hidden
              />
              {/* biome-ignore lint/a11y/useSemanticElements: Preserve the established keyboard-accessible upload drop-zone contract. */}
              <div
                className={dragActive ? 'asset-drop-zone asset-drop-zone-active' : 'asset-drop-zone'}
                onClick={() => state.fileInputRef.current?.click()}
                onDragEnter={(event) => {
                  event.preventDefault()
                  state.setDragActive(true)
                }}
                onDragLeave={(event) => {
                  event.preventDefault()
                  state.setDragActive(false)
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={actions.handleDrop}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    state.fileInputRef.current?.click()
                  }
                }}
                role="button"
                tabIndex={0}
              >
                <UploadCloud size={30} />
                <strong>{libraryCopy.chooseFile}</strong>
              </div>
              {localUploadResult?.storage ? (
                <div className="local-upload-result">
                  <span>{t.storageUrl}</span>
                  <button
                    className="link-button"
                    onClick={() => void onCopy(localUploadResult.storage?.publicUrl ?? '', t.publicUrlCopied)}
                    type="button"
                  >
                    {localUploadResult.storage.publicUrl}
                  </button>
                  {localUploadResult.asset && libraryKind === 'virtual_human' ? (
                    <>
                      <span>{t.assetUrlAddress}</span>
                      <button
                        className="link-button"
                        onClick={() => void onCopy(localUploadResult.asset?.assetUrl ?? '', t.assetUrlCopied)}
                        type="button"
                      >
                        {localUploadResult.asset.assetUrl}
                      </button>
                      <small>
                        {formatMessage(t.assetStatus, {
                          status: assetStatusLabel(localUploadResult.asset.status, language),
                        })}
                      </small>
                    </>
                  ) : (
                    <small>
                      {localUploadResult.errorMessage
                        ? rendererErrorMessage(localUploadResult.errorMessage, language, 'assets.operation')
                        : t.storageFallback}
                    </small>
                  )}
                </div>
              ) : null}
            </>
          )}
        </>
      ) : null}
    </ModalSurface>
  )
}

import { ObjectStorageDraftStore } from './ObjectStorageDraftStore'
import { useSettingsDraftSession, useSettingsDraftStatus } from './SettingsDraftContext'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { ObjectStorageConfig, ObjectStorageVendor } from '@hoodmagic/video-core'
import { TestTube2, UploadCloud } from 'lucide-react'
import type { JSX } from 'react'
import { useEffect, useRef, useState } from 'react'

import type { VideoToolApi } from '../../../../shared/video'
import { formatMessage, getCopy, rendererErrorMessage } from '../../i18n'
import { ObjectStorageConfigForm } from './ObjectStorageConfigForm'
import type { SettingsSaveState } from './SettingsSaveButton'
import { SettingsSaveButton } from './SettingsSaveButton'
import './objectStorageSettings.css'

type ObjectStorageSettingsProps = {
  api: VideoToolApi
  initialConfig: ObjectStorageConfig
  language: InterfaceLanguage
  onSaved: (config: ObjectStorageConfig) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
}

const cloneConfig = (config: ObjectStorageConfig): ObjectStorageConfig =>
  JSON.parse(JSON.stringify(config)) as ObjectStorageConfig

const createDefaultObjectStorageConfig = (): ObjectStorageConfig => ({
  enabled: true,
  vendor: 'aliyun-oss',
  authMode: 'long_term_key',
  region: 'oss-cn-beijing',
  endpoint: 'oss-cn-beijing.aliyuncs.com',
  bucket: '',
  keyPrefix: 'hoodmagic',
  generatePublicUrl: true,
  credentialRefreshBeforeExpireSeconds: 300,
  autoCreateSeedanceAsset: false,
  autoPollAssetActive: false,
})

export const isSupportedObjectStorageVendor = (vendor: ObjectStorageVendor): boolean =>
  ['aliyun-oss', 'volcengine-tos', 'tencent-cos'].includes(vendor)

export function ObjectStorageSettings({
  api,
  initialConfig,
  language,
  onSaved,
  onError,
}: ObjectStorageSettingsProps): JSX.Element {
  const t = getCopy(language).storage
  const draftSession = useSettingsDraftSession()
  const [draftStore] = useState(() => draftSession?.cache('object-storage-draft-store', () => new ObjectStorageDraftStore(initialConfig), (store) => store.dispose()) ?? new ObjectStorageDraftStore(initialConfig))
  const [draft, renderDraft] = useState<ObjectStorageConfig>(() => draftStore.value)
  const mounted = useRef(true)
  const running = useRef(false)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const setDraft = (config: ObjectStorageConfig) => { renderDraft(draftStore.select(config)); draftSession?.setDirty('object-storage', draftStore.dirty) }
  const [busy, setBusy] = useState(false)
  const [saveState, setSaveState] = useState<SettingsSaveState>('idle')
  const [connections, setConnections] = useState<ObjectStorageConfig[]>([])
  useSettingsDraftStatus('object-storage', draftStore.dirty, busy)
  const resetFeedbackAfter = (delay: number) => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
    feedbackTimer.current = setTimeout(() => { if (mounted.current) setSaveState('idle') }, delay)
  }
  useEffect(() => { mounted.current = true; return () => {
    mounted.current = false
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
    queueMicrotask(() => { if (!mounted.current && !draftSession) draftStore.dispose() })
  } }, [draftStore, draftSession])
  const unsupportedVendor = !isSupportedObjectStorageVendor(draft.vendor)
  const controlsDisabled = busy || unsupportedVendor || draft.archived === true
  const vendorLabel = {
    'aliyun-oss': t.vendors.aliyun,
    'volcengine-tos': t.vendors.volcano,
    'tencent-cos': t.vendors.tencent,
  }[draft.vendor]

  useEffect(() => {
    renderDraft(draftStore.refresh(initialConfig))
  }, [draftStore, initialConfig])
  useEffect(() => {
    let active = true
    void api
      .listObjectStorageConnections()
      .then((items) => {
        if (!active) return
        setConnections(items)
        renderDraft(draftStore.bindLegacy(items))
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [api, draftStore])

  const updateDraft = (patch: Partial<ObjectStorageConfig>): void => {
    renderDraft(draftStore.update(patch))
    draftSession?.setDirty('object-storage', draftStore.dirty)
  }

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (running.current) return
    running.current = true
    draftSession?.setBusy('object-storage', true)
    setBusy(true)
    try {
      await action()
    } catch (error) {
      console.warn('[object-storage-settings]', error)
      setSaveState('error')
      resetFeedbackAfter(2200)
      onError(rendererErrorMessage(error, language, 'storage.operation'))
    } finally {
      running.current = false
      draftSession?.setBusy('object-storage', false)
      if (mounted.current) setBusy(false)
    }
  }

  const save = async (): Promise<void> => {
    if (unsupportedVendor) return
    setSaveState('saving')
    const submission = draftStore.capture()
    const saved = await api.saveObjectStorageConnection(submission.value)
    if (!mounted.current) return
    renderDraft(draftStore.accept(submission, saved))
    draftSession?.setDirty('object-storage', draftStore.dirty)
    setSaveState('idle')
    try {
      const [items, currentDefault] = await Promise.all([api.listObjectStorageConnections(), api.getObjectStorageConfig()])
      if (!mounted.current) return
      setConnections(items)
      if (currentDefault.connectionId === saved.connectionId) onSaved(currentDefault)
    } catch {
      onError(language === 'zh' ? '\u8bbe\u7f6e\u5df2\u4fdd\u5b58\uff0c\u4f46\u8fde\u63a5\u5217\u8868\u5237\u65b0\u5931\u8d25\u3002\u8bf7\u91cd\u65b0\u6253\u5f00\u8bbe\u7f6e\u5237\u65b0\uff0c\u65e0\u9700\u91cd\u590d\u4fdd\u5b58\u3002' : 'Settings were saved, but the connection list did not refresh. Reopen Settings to refresh; do not save again.')
    }
  }

  const testConnection = async (): Promise<void> => {
    if (unsupportedVendor) return
    const result = await api.testObjectStorageConnection(draft)
    if (!result.ok) {
      console.warn('[object-storage-settings] connection test failed', result.message)
      onError(rendererErrorMessage(result.message, language, 'storage.operation'))
      return
    }
  }

  const testSts = async (): Promise<void> => {
    if (unsupportedVendor) return
    const result = await api.testObjectStorageSts(draft)
    if (!result.ok) {
      console.warn('[object-storage-settings] STS test failed', result.message)
      onError(rendererErrorMessage(result.message, language, 'storage.operation'))
      return
    }
  }

  const uploadTestFile = async (): Promise<void> => {
    if (unsupportedVendor) return
    await api.testObjectStorageUploadFile(draft)
  }

  return (
    <>
    <section className="panel settings-panel object-storage-panel">
      <div className="panel-heading settings-panel-heading">
        <h2>{t.settingsTitle}</h2>
        <SettingsSaveButton
          busy={controlsDisabled}
          label={saveState === 'saving' ? t.saving : t.saveShort}
          onClick={() => void run(save)}
          saveState={saveState}
        />
      </div>
      <div className="settings-save-feedback" aria-live="polite">
        {saveState === 'error' ? t.saveErrorHint : t.saveHint}
      </div>
      <p className="notice">{t.localCredentialNotice}</p>
      <div className="object-storage-actions">
        {connections
          .filter((item) => !item.archived)
          .map((item) => (
            <button
              type="button"
              className="secondary-button"
              key={item.connectionId}
              disabled={busy}
              onClick={() => setDraft(cloneConfig(item))}
            >
              {item.name || item.vendor}
              {item.connectionId === initialConfig.connectionId ? t.defaultConnectionSuffix : ''}
            </button>
          ))}
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() =>
            setDraft({
              ...createDefaultObjectStorageConfig(),
              enabled: true,
              autoCreateSeedanceAsset: false,
              autoPollAssetActive: false,
            })
          }
        >
          {t.newConnection}
        </button>
      </div>
      <label className="field">
        <span>{t.connectionName}</span>
        <input
          disabled={controlsDisabled}
          value={draft.name ?? ''}
          onChange={(event) => updateDraft({ name: event.target.value })}
        />
      </label>
      {draft.connectionId ? (
        <div className="object-storage-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={controlsDisabled}
            onClick={() =>
              void run(async () => {
                const saved = await api.setDefaultObjectStorageConnection(draft.connectionId!)
                onSaved(saved)
                setDraft(saved)
              })
            }
          >
            {t.useForNewUploads}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={controlsDisabled}
            onClick={() =>
              void run(async () => {
                setConnections(await api.archiveObjectStorageConnection(draft.connectionId!))
                onSaved(await api.getObjectStorageConfig())
                setDraft({ ...createDefaultObjectStorageConfig(), enabled: true })
              })
            }
          >
            {t.removeRetainHistory}
          </button>
        </div>
      ) : null}
      <p className="notice">{t.publicObjectsNotice}</p>
      {unsupportedVendor ? (
        <output className="notice">{formatMessage(t.unsupportedVendor, { vendor: vendorLabel })}</output>
      ) : null}
      <ObjectStorageConfigForm
        config={draft}
        disabled={controlsDisabled}
        language={language}
        onChange={updateDraft}
        unsupportedVendor={unsupportedVendor}
        vendorLabel={vendorLabel}
      />
      <div className="object-storage-actions">
        <button
          className="secondary-button"
          disabled={controlsDisabled}
          onClick={() => void run(testConnection)}
          type="button"
        >
          <TestTube2 size={15} />
          <span>{t.testConnection}</span>
        </button>
        <button
          className="secondary-button"
          disabled={controlsDisabled}
          onClick={() => void run(testSts)}
          type="button"
        >
          <TestTube2 size={15} />
          <span>{t.testSts}</span>
        </button>
        <button
          className="secondary-button"
          disabled={controlsDisabled}
          onClick={() => void run(uploadTestFile)}
          type="button"
        >
          <UploadCloud size={15} />
          <span>{t.uploadTestFile}</span>
        </button>
      </div>
    </section>

    </>
  )
}

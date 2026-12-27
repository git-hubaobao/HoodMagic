import { bailianServiceBaseUrl } from '@hoodmagic/video-core'
import { ArrowLeft, ChevronRight, ExternalLink, Eye, EyeOff, Plus, Power, RefreshCw, X } from 'lucide-react'
import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import { ActionMenu } from '../ActionMenu'
import { ModalSurface } from '../ModalSurface'
import { SelectMenu } from '../SelectMenu'
import type { NotificationCallbacks } from '../../app/NotificationOwnership'
import { MediaCatalogSettingsModelRow } from './MediaCatalogSettingsModelManagementActions'
import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import { OfficialProviderLogo } from './OfficialProviderLogo'
import { ProviderInstallationRemovalDialog } from './ProviderInstallationRemovalDialog'
import type {
  ProviderDefinitionPublicDto,
  ProviderInstallationPublicDto,
  ProviderInstallationSettingsApi,
} from './ProviderInstallationSettingsContracts'
import { ProviderManualModelDialog, ProviderModelPreviewDialog } from './ProviderModelDialogs'
import { useSettingsDraftSession, useSettingsDraftStatus } from './SettingsDraftContext'
import { useProviderOrder, type ProviderOrderApi } from './useProviderOrder'
import { ProviderOrderHandle, providerOrderDrop, providerOrderOver, type ProviderOrderDrag } from './ProviderOrderHandle'
import './provider-order.css'
import type { useProviderInstallationSettings } from './useProviderInstallationSettings'

type Props = Readonly<{
  copy: MediaCatalogCopy
  language: 'en' | 'zh'
  publicApi: ProviderInstallationSettingsApi
  settings: ReturnType<typeof useProviderInstallationSettings>
  captureNotificationOperation?: () => NotificationCallbacks
  onOpenNetworkSettings?(): void
  preferenceApi?: ProviderOrderApi
  onOrderError?(message: string): void
  onChooseDefaults?(): void
}>

type ProviderDraft = {
  definitionId?: string
  serviceScope?: string
  label: string
  values: Record<string, string>
  clearKeys: readonly string[]
  editedKeys: readonly string[]
}

function ProviderForm({
  copy,
  language,
  settings,
  publicApi,
  installation,
  onSaved,
  onCancel,
  fixedDefinition,
  onDirty,
  inDialog = false,
  nameInputRef,
  savedDraft: providedDraft,
  onDraft,
  initialServiceScope,
}: Props & {
  initialServiceScope?: string
  savedDraft?: ProviderDraft | undefined
  onDraft?(draft: ProviderDraft): void
  nameInputRef?: RefObject<HTMLInputElement | null>
  inDialog?: boolean
  installation?: ProviderInstallationPublicDto
  fixedDefinition?: ProviderDefinitionPublicDto
  onDirty?(dirty: boolean): void
  onSaved(id: string): void
  onCancel(): void
}) {
  const draftSession = useSettingsDraftSession()
  const sessionDraftKey = `provider:${installation?.id ?? `new:${fixedDefinition?.id ?? 'compatible'}`}`
  const savedDraft =
    providedDraft ?? draftSession?.cache<ProviderDraft | undefined>(`${sessionDraftKey}:value`, () => undefined)
  const fieldId = useId()
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const touch = (key: string) => setTouched((current) => new Set([...current, key]))
  const [definitionId, setDefinitionId] = useState(
    installation?.providerDefinitionId ??
      savedDraft?.definitionId ??
      fixedDefinition?.id ??
      settings.definitions.find((item) => item.id === 'third-party-compatible' && item.compatibleProtocol)?.id ??
      settings.definitions.find((item) => item.compatibleProtocol)?.id ??
      '',
  )
  const definition = settings.definitions.find((item) => item.id === definitionId)
  const official = installation ? installation.connectionKind === 'official' : Boolean(fixedDefinition)
  const [label, setLabel] = useState(savedDraft?.label ?? installation?.label ?? '')
  const [values, setValues] = useState<Record<string, string>>(
    () =>
      savedDraft?.values ??
      (!installation && official && definition?.officialUrlPreset
        ? {
            baseUrl:
              definition.serviceScopes?.find((scope) => scope.id === initialServiceScope)?.officialUrlPreset ??
              definition.officialUrlPreset,
          }
        : {}),
  )
  const [baseline, setBaseline] = useState<Record<string, string>>({})
  const [editorReady, setEditorReady] = useState(!installation)
  const [readError, setReadError] = useState(false)
  const [clearKeys, setClearKeys] = useState<ReadonlySet<string>>(new Set(savedDraft?.clearKeys))
  const edited = useRef(new Set<string>(savedDraft?.editedKeys))
  const zh = language === 'zh'
  const installationId = installation?.id
  useEffect(() => {
    if (!installationId) return
    let cancelled = false
    setReadError(false)
    void publicApi
      .getProviderInstallationEditorData({ providerInstallationId: installationId })
      .then((data) => {
        if (cancelled) return
        const editableValues = Object.fromEntries(
          Object.entries(data.editableValues ?? {}).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
        setBaseline(editableValues)
        setValues((current) => ({
          ...editableValues,
          ...Object.fromEntries(Object.entries(current).filter(([key]) => edited.current.has(key))),
        }))
        setEditorReady(true)
      })
      .catch(() => {
        if (!cancelled) {
          setReadError(true)
          setEditorReady(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [installationId, publicApi])
  const [showDraft, setShowDraft] = useState(false)
  const [serviceScope, setServiceScope] = useState(
    savedDraft?.serviceScope ??
      initialServiceScope ??
      (!installation && definition?.id === 'volcengine' ? 'volcengine.ark-language-image-video' : ''),
  )
  const website = official
    ? providerWebsite(
        definition,
        serviceScope === 'volcengine.seed-audio' || Boolean(installation?.mediaKinds.includes('audio')),
      )
    : undefined
  const serviceDrafts = useRef<Record<string, Record<string, string>>>({})
  const servicePreset = definition?.serviceScopes?.find((scope) => scope.id === serviceScope)?.officialUrlPreset
  const changeServiceScope = (scope: string) => {
    serviceDrafts.current[serviceScope] = { ...values }
    setServiceScope(scope)
    setTouched(new Set())
    setShowDraft(false)
    if (definition?.id === 'volcengine') {
      setValues(
        serviceDrafts.current[scope] ?? {
          baseUrl:
            definition.serviceScopes?.find((item) => item.id === scope)?.officialUrlPreset ??
            definition.officialUrlPreset ??
            '',
        },
      )
      edited.current.clear()
      setClearKeys(new Set())
    } else if (definition?.id === 'bailian' && scope) {
      setValue('baseUrl', bailianServiceBaseUrl(values.baseUrl || definition.officialUrlPreset || '', scope))
    }
  }
  const configured = new Set(installation?.fieldStatuses.filter((item) => item.configured).map((item) => item.key))
  const setValue = (key: string, value: string) => {
    edited.current.add(key)
    setClearKeys((current) => new Set([...current].filter((entry) => entry !== key)))
    setValues((current) => ({ ...current, [key]: value }))
  }
  const value = (field: NonNullable<typeof definition>['fields'][number]) =>
    values[field.key] ??
    field.defaultValue ??
    (!installation && field.options?.length === 1 ? (field.options[0]?.value ?? '') : '')
  const missing =
    definition?.fields.filter(
      (field) => field.required && !clearKeys.has(field.key) && !configured.has(field.key) && !value(field).trim(),
    ) ?? []
  const connectionChanged =
    clearKeys.size > 0 ||
    Object.entries(values).some(([key, item]) => edited.current.has(key) && item !== (baseline[key] ?? ''))
  const changed = !installation || connectionChanged || (label.trim() && label.trim() !== installation.label)
  const sessionDirty =
    editorReady &&
    (installation ? Boolean(changed) : edited.current.size > 0 || clearKeys.size > 0 || Boolean(label.trim()))
  useSettingsDraftStatus(sessionDraftKey, sessionDirty, settings.operationBusy)
  useEffect(() => {
    // A display-name draft does not alter the saved transport. Endpoint and
    // credential drafts still block discovery until they are saved/discarded.
    onDirty?.(Boolean(installation && connectionChanged))
  }, [connectionChanged, installation, onDirty])
  useEffect(() => {
    if (!editorReady) return
    const draft = {
      definitionId,
      serviceScope,
      label,
      values,
      clearKeys: [...clearKeys],
      editedKeys: [...edited.current],
    }
    draftSession?.put(`${sessionDraftKey}:value`, draft)
    onDraft?.(draft)
  }, [draftSession, sessionDraftKey, definitionId, serviceScope, label, values, clearKeys, editorReady, onDraft])
  const invalidField = (key: string) => touched.has(key) && missing.some((field) => field.key === key)
  const nameInvalid = touched.has('name') && !official && !installation && !label.trim()
  const save = async () => {
    setTouched(new Set(['name', ...(definition?.fields.map((field) => field.key) ?? [])]))
    if (
      !definition ||
      missing.length ||
      (!official && !installation && !label.trim()) ||
      !changed ||
      settings.busy ||
      !editorReady
    )
      return
    const result = await settings.run(() =>
      publicApi.upsertProviderInstallation({
        providerDefinitionId: definition.id,
        connectionKind: installation?.connectionKind ?? (official ? 'official' : 'custom'),
        ...(serviceScope ? { serviceScope } : {}),
        configurationValues: Object.fromEntries(
          definition.fields
            .filter((field) => field.control !== 'secret')
            .map((field) => [field.key, value(field)])
            .filter(
              ([key, entry]) => (edited.current.has(key ?? '') || !installation) && entry !== baseline[key ?? ''],
            ),
        ),
        credentialUpdates: Object.fromEntries(
          definition.fields
            .filter((field) => field.control === 'secret')
            .map((field) => [
              field.key,
              clearKeys.has(field.key)
                ? { action: 'clear' as const }
                : value(field).trim()
                  ? { action: 'replace' as const, value: value(field).trim() }
                  : { action: 'unchanged' as const },
            ]),
        ),
        ...(installation ? { providerInstallationId: installation.id, enabled: installation.enabled } : {}),
        ...(label.trim() ? { label: label.trim() } : {}),
      }),
    )
    if (result) {
      draftSession?.setDirty(sessionDraftKey, false)
      draftSession?.remove(`${sessionDraftKey}:value`)
      setBaseline(
        Object.fromEntries(
          Object.entries(values).filter(
            ([key]) => definition.fields.find((field) => field.key === key)?.control !== 'secret',
          ),
        ),
      )
      edited.current.clear()
      setClearKeys(new Set())
      setValues((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([key]) => definition.fields.find((field) => field.key === key)?.control !== 'secret',
          ),
        ),
      )
      onSaved(result.id)
    }
  }
  const renderField = (field: NonNullable<typeof definition>['fields'][number]) =>
    field.control === 'select' ? (
      <div className="field settings-field" key={field.key}>
        <span>{field.label}</span>
        <SelectMenu
          ariaLabel={field.label}
          disabled={settings.busy}
          value={value(field)}
          onChange={(entry) => setValue(field.key, entry)}
          options={[
            { label: configured.has(field.key) ? copy.keepExistingValue : copy.selectOption, value: '' },
            ...(field.options ?? []),
          ]}
        />
      </div>
    ) : (
      <div className="field settings-field" key={field.key}>
        <div className="settings-field-label">
          <label htmlFor={`${fieldId}-${field.key}`}>
            {field.label}
            {field.required ? ' *' : ''}
          </label>
          {field.control === 'secret' && website ? (
            <a href={website} target="_blank" rel="noreferrer" className="settings-key-help">
              {definition?.label} <ExternalLink size={14} aria-hidden="true" />
            </a>
          ) : null}
        </div>
        <div className="settings-input-group">
          <input
            id={`${fieldId}-${field.key}`}
            aria-invalid={invalidField(field.key) || undefined}
            aria-describedby={`${fieldId}-${field.key}-help`}
            onBlur={() => touch(field.key)}
            name={field.key}
            autoComplete={field.control === 'secret' ? 'new-password' : 'off'}
            disabled={settings.busy || !editorReady}
            placeholder={
              configured.has(field.key)
                ? field.control === 'secret'
                  ? clearKeys.has(field.key)
                    ? zh
                      ? '保存后清除'
                      : 'Cleared on save'
                    : '••••••••'
                  : copy.keepExistingValue
                : field.key === 'baseUrl'
                  ? ((official ? definition?.officialUrlPreset : undefined) ?? 'https://api.example.com/v1')
                  : undefined
            }
            type={field.control === 'secret' && !showDraft ? 'password' : 'text'}
            required={field.required && !configured.has(field.key)}
            value={value(field)}
            onChange={(event) => setValue(field.key, event.target.value)}
          />
          {field.control === 'secret' ? (
            <button
              type="button"
              className="icon-button"
              aria-label={showDraft ? copy.hideDraft : copy.showDraft}
              title={showDraft ? copy.hideDraft : copy.showDraft}
              onClick={() => setShowDraft(!showDraft)}
            >
              {showDraft ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          ) : field.key === 'baseUrl' && official && definition?.officialUrlPreset ? (
            <button
              type="button"
              className="icon-button"
              disabled={settings.busy}
              aria-label={copy.resetUrl}
              title={copy.resetUrl}
              onClick={() =>
                setValue(
                  'baseUrl',
                  definition.id === 'bailian'
                    ? bailianServiceBaseUrl(
                        values.baseUrl || definition.officialUrlPreset || '',
                        serviceScope || (values.baseUrl?.includes('/api/v1') ? 'bailian.video' : 'bailian.text'),
                      )
                    : (servicePreset ??
                        (installation?.mediaKinds.includes('audio') && definition.id === 'volcengine'
                          ? definition.serviceScopes?.find((scope) => scope.id === 'volcengine.seed-audio')
                              ?.officialUrlPreset
                          : definition.officialUrlPreset) ??
                        ''),
                )
              }
            >
              <RefreshCw size={16} />
            </button>
          ) : null}
        </div>
        {field.control === 'secret' && configured.has(field.key) ? (
          <div className="settings-secret-actions">
            <button
              type="button"
              disabled={settings.busy}
              onClick={() => {
                setValue(field.key, '')
                document.getElementById(`${fieldId}-${field.key}`)?.focus()
              }}
            >
              {zh ? '替换密钥' : 'Replace key'}
            </button>
            <button
              type="button"
              disabled={settings.busy}
              onClick={() => {
                setValues((current) => ({ ...current, [field.key]: '' }))
                setClearKeys(
                  (current) =>
                    new Set(
                      current.has(field.key)
                        ? [...current].filter((key) => key !== field.key)
                        : [...current, field.key],
                    ),
                )
              }}
            >
              {clearKeys.has(field.key)
                ? zh
                  ? '保留原密钥'
                  : 'Keep saved key'
                : zh
                  ? '清除已保存密钥'
                  : 'Clear saved key'}
            </button>
          </div>
        ) : null}
        <small
          id={`${fieldId}-${field.key}-help`}
          className={invalidField(field.key) ? 'settings-field-help settings-field-error' : 'settings-field-help'}
        >
          {invalidField(field.key)
            ? copy.enterRequired(field.label)
            : configured.has(field.key)
              ? field.control === 'secret'
                ? copy.savedKeyHint
                : copy.keepExistingValue
              : ''}
        </small>
      </div>
    )
  const commonFields = [...(definition?.fields ?? [])]
    .filter((field) => field.key === 'apiKey' || field.key === 'baseUrl')
    .sort((a) => (a.key === 'baseUrl' ? -1 : 1))
  const moreFields = definition?.fields.filter((field) => field.key !== 'apiKey' && field.key !== 'baseUrl') ?? []
  return (
    <form
      className={inDialog ? 'settings-provider-form settings-provider-form-dialog' : 'settings-provider-form'}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className={inDialog ? 'settings-dialog-body settings-provider-fields' : 'settings-provider-fields'}>
        {!inDialog ? <h4 className="settings-form-section-title">{copy.connectionSettings}</h4> : null}
        <label className="field settings-field">
          <span>{copy.providerName}</span>
          <div className="settings-input-group">
            <input
              ref={nameInputRef}
              aria-label={copy.providerName}
              aria-invalid={nameInvalid || undefined}
              aria-describedby={!official && !installation ? `${fieldId}-name-help` : undefined}
              onBlur={() => touch('name')}
              autoComplete="off"
              disabled={settings.busy}
              value={label}
              placeholder={definition?.label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          {!official && !installation ? (
            <small
              id={`${fieldId}-name-help`}
              className={nameInvalid ? 'settings-field-help settings-field-error' : 'settings-field-help'}
              style={{ minHeight: 18 }}
            >
              {nameInvalid ? copy.enterRequired(copy.providerName) : ''}
            </small>
          ) : null}
        </label>
        {!installation && !fixedDefinition ? (
          <div className="field settings-field">
            <span>{copy.interfaceType}</span>
            <SelectMenu
              ariaLabel={copy.interfaceType}
              disabled={settings.busy}
              value={definitionId}
              onChange={(id) => {
                setDefinitionId(id)
                setValues({})
                setTouched(new Set())
                setShowDraft(false)
                setServiceScope('')
              }}
              options={settings.definitions
                .filter((item) => item.compatibleProtocol)
                .map((item) => ({ label: item.label, value: item.id }))}
            />
          </div>
        ) : null}
        {installation?.connectionKind === 'custom' && installation.providerDefinitionId !== 'third-party-compatible' ? (
          <small className="settings-field-help">
            {zh
              ? '此连接保留原接口协议。使用统一第三方视频或多厂商模型时，请通过“添加供应商”选择“第三方兼容服务”；旧连接与历史任务保留。'
              : 'This connection retains its original protocol. For unified third-party video or multiple model vendors, use Add provider and select Third-party compatible service. Existing connections and tasks are retained.'}
          </small>
        ) : null}
        {!installation && official && definition?.serviceScopes?.length ? (
          <div className="field settings-field">
            <span>{copy.selectSlot}</span>
            <SelectMenu
              ariaLabel={copy.selectSlot}
              value={serviceScope}
              disabled={settings.busy}
              onChange={changeServiceScope}
              options={[
                { value: '', label: copy.selectOption },
                ...definition.serviceScopes.map((scope) => ({ value: scope.id, label: scope.label })),
              ]}
            />
            {definition.id === 'volcengine' ? (
              <small className="settings-field-help">
                {zh
                  ? 'Ark 与 Seed Audio 使用独立密钥。Seed Audio 请使用语音控制台新版 API Key；内置目录不验证账号权限。'
                  : 'Ark and Seed Audio use separate keys. Use a new API Key from the speech console for Seed Audio. The built-in catalog does not verify account access.'}
              </small>
            ) : null}
          </div>
        ) : null}
        {(installation?.serviceScope ?? serviceScope) === 'minimax.music' ? (
          <small className="settings-field-help">
            {zh
              ? 'MiniMax Music 付费接口自 2026 年 8 月 20 日起仅向历史付费用户继续提供服务，免费接口已停止；语音服务可用不代表音乐已获授权。'
              : 'Since August 20, 2026, paid MiniMax Music APIs remain available only to existing paid users; free APIs have stopped. Speech access does not grant music access.'}
          </small>
        ) : (installation?.serviceScope ?? serviceScope) === 'bailian.music' ? (
          <small className="settings-field-help">
            {zh
              ? '百炼 Fun-Music 需申请邀测，仅支持华北 2（北京）地域；请确认所选音乐型号已开通。'
              : 'Bailian Fun-Music requires invitation access and is available only in China North 2 (Beijing). Confirm access to the selected music model.'}
          </small>
        ) : null}
        {commonFields.map(renderField)}
        {moreFields.length ? (
          <details className="settings-more-options">
            <summary>{copy.moreOptions}</summary>
            <div className="settings-provider-fields">{moreFields.map(renderField)}</div>
          </details>
        ) : null}
        {!installation && missing.length ? (
          <small className="settings-field-help">{copy.requiredHint}</small>
        ) : null}
        {readError ? (
          <output role="alert">
            {zh
              ? '配置读取失败，保留现有设置；可稍后重新打开或填写替换值。'
              : 'Could not load editable settings. Existing settings are retained.'}
          </output>
        ) : null}
        {settings.operationError ? <output role="alert">{settings.operationError}</output> : null}
      </div>
      <footer className={inDialog ? 'settings-dialog-footer' : 'settings-form-actions'}>
        <button
          className="secondary-button"
          disabled={settings.busy}
          onClick={() => {
            draftSession?.setDirty(sessionDraftKey, false)
            draftSession?.remove(`${sessionDraftKey}:value`)
            onCancel()
          }}
          type="button"
        >
          {inDialog ? copy.cancelEdit : copy.cancelChanges}
        </button>
        <button
          className={installation && !changed ? 'secondary-button' : 'primary-button'}
          disabled={
            settings.busy ||
            !editorReady ||
            !definition ||
            missing.length > 0 ||
            (!official && !installation && !label.trim()) ||
            !changed
          }
          type="submit"
        >
          <span className="action-label">
            {settings.busy ? copy.loading : installation || official ? copy.saveProvider : copy.addProvider}
          </span>
        </button>
      </footer>
    </form>
  )
}

const providerWebsite = (definition: ProviderDefinitionPublicDto | undefined, seedAudio = false) =>
  definition?.vendorGroupId === 'minimax'
    ? 'https://platform.minimaxi.com'
    : definition?.vendorGroupId === 'volcengine'
      ? seedAudio
        ? 'https://console.volcengine.com/speech/new/setting/apikeys'
        : 'https://console.volcengine.com/ark'
      : definition?.vendorGroupId === 'openai'
        ? 'https://platform.openai.com'
        : undefined

const officialVendorOrder = ['volcengine', 'bailian', 'minimax', 'deepseek', 'openai', 'google']

export function ProviderInstallationEditor({
  copy,
  language,
  publicApi,
  settings,
  captureNotificationOperation,
  onOpenNetworkSettings,
  preferenceApi,
  onOrderError,
  onChooseDefaults,
}: Props) {
  const zh = language === 'zh'
  const [test, setTest] = useState<{ id: string; state: NonNullable<ProviderInstallationPublicDto['lastTest']>['state'] }>()
  const [detailOpen, setDetailOpen] = useState(false)
  const origin = useRef<HTMLElement | null>(null)
  const detailRef = useRef<HTMLElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const returnToProviders = () => {
    setDetailOpen(false)
    requestAnimationFrame(() => {
      const target = origin.current
      if (target?.isConnected && target.getClientRects().length) target.focus()
      else sidebarRef.current?.querySelector('input')?.focus()
    })
  }
  const addTitleId = useId()
  const newProviderInputRef = useRef<HTMLInputElement>(null)
  const draftSession = useSettingsDraftSession()
  const drafts = useRef(
    draftSession?.cache('provider-form-drafts', () => new Map<string, ProviderDraft>()) ??
      new Map<string, ProviderDraft>(),
  )
  const navigation = draftSession?.cache('provider-navigation', () => ({
    selectedId: '',
    definitionId: '',
    newOfficial: '',
  }))
  const [selectedId, setSelectedId] = useState(navigation?.selectedId ?? '')
  const selectedDefinitionId = useRef(navigation?.definitionId ?? '')
  const [draftRevision, setDraftRevision] = useState(0)
  const [search, setSearch] = useState('')
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const selectedInstanceRef = useRef<HTMLButtonElement>(null)
  const [modelSearch, setModelSearch] = useState('')
  const [kind, setKind] = useState('')
  const [adding, setAdding] = useState(false)
  const [newOfficial, setNewOfficial] = useState(navigation?.newOfficial ?? '')
  const [connectionDirty, setConnectionDirty] = useState(false)
  const [addingSeedAudio, setAddingSeedAudio] = useState(false)
  const configureSeedAudio = () => {
    setDialog(null)
    setAddingSeedAudio(true)
    setAdding(true)
  }
  const [dialog, setDialog] = useState<'preview' | 'manual' | 'remove' | 'test' | null>(null)
  const defaultOfficials = settings.definitions
    .filter((item) => item.officialSetup)
    .sort((left, right) => {
      const rank = (item: ProviderDefinitionPublicDto) => {
        const index = officialVendorOrder.indexOf(item.vendorGroupId)
        return index < 0 ? officialVendorOrder.length : index
      }
      return rank(left) - rank(right)
    })
  const order = useProviderOrder(preferenceApi, defaultOfficials.map(item => item.id), settings.installations,
    onOrderError ?? (() => {}), language)
  const officials = order.order.officialDefinitionIds.flatMap(id => defaultOfficials.filter(item => item.id === id))
  const orderDrag = useRef<ProviderOrderDrag>(null)
  const orderDisabled = order.busy || settings.busy || Boolean(search.trim())
  const sorting = (id: string, group: string, label: string, ids: readonly string[]) => order.available ? <ProviderOrderHandle id={id} group={group} label={label} ids={ids} disabled={orderDisabled} language={language} drag={orderDrag} move={order.move} /> : null
  const requestedInstallation = settings.installations.find((item) => item.id === selectedId)
  const fallbackDefinition =
    officials.find(
      (item) => item.id === (selectedId.startsWith('official:') ? selectedId.slice(9) : selectedDefinitionId.current),
    ) ?? officials[0]
  const firstInstanceId = fallbackDefinition ? order.order.officialInstallationIds[fallbackDefinition.id]?.[0] : undefined
  const firstInstance = settings.installations.find(item => item.id === firstInstanceId)
  const activeId =
    requestedInstallation?.id ??
    (fallbackDefinition
      ? newOfficial === fallbackDefinition.id
        ? `official:${fallbackDefinition.id}`
        : (firstInstance?.id ?? `official:${fallbackDefinition.id}`)
      : (settings.installations[0]?.id ?? ''))
  const officialId = activeId.startsWith('official:') ? activeId.slice(9) : ''
  const installation = settings.installations.find((item) => item.id === activeId)
  const definition = settings.definitions.find((item) => item.id === (installation?.providerDefinitionId ?? officialId))
  const selectProvider = (id: string) => {
    if (sidebarRef.current?.contains(document.activeElement)) origin.current = document.activeElement as HTMLElement
    setDetailOpen(true)
    requestAnimationFrame(() => {
      const back = detailRef.current?.querySelector<HTMLButtonElement>('.provider-back')
      if (back?.getClientRects().length) back.focus()
      if (detailRef.current) detailRef.current.scrollTop = 0
    })
    settings.clearOperationError()
    setTest(undefined)
    setSelectedId(id)
    setNewOfficial('')
    setDialog(null)
    setModelSearch('')
    setKind('')
    setConnectionDirty(false)
    selectedDefinitionId.current =
      settings.installations.find((item) => item.id === id)?.providerDefinitionId ??
      (id.startsWith('official:') ? id.slice(9) : '')
    if (navigation) {
      navigation.selectedId = id
      navigation.definitionId = selectedDefinitionId.current
      navigation.newOfficial = ''
    }
  }
  const startConfiguration = (definitionId: string) => {
    selectProvider(`official:${definitionId}`)
    setNewOfficial(definitionId)
    if (navigation) navigation.newOfficial = definitionId
  }
  useEffect(() => {
    if (!activeId) return
    selectedDefinitionId.current = definition?.id ?? ''
    if (activeId !== selectedId) setSelectedId(activeId)
    if (navigation) {
      navigation.selectedId = activeId
      navigation.definitionId = selectedDefinitionId.current
    }
  }, [activeId, selectedId, definition?.id, navigation])
  const selectedInstanceId = installation?.id
  const selectedOfficialDefinition =
    installation?.connectionKind === 'official' ? installation.providerDefinitionId : undefined
  useEffect(() => {
    if (!selectedInstanceId || !selectedOfficialDefinition) return
    setExpandedGroups((current) => ({ ...current, [selectedOfficialDefinition]: true }))
    const frame = requestAnimationFrame(() => selectedInstanceRef.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [selectedInstanceId, selectedOfficialDefinition])
  const website = providerWebsite(definition, Boolean(installation?.mediaKinds.includes('audio')))
  const providers = settings.installations.filter((item) =>
    `${item.label} ${item.providerLabel} ${settings.models
      .filter((model) => model.installationId === item.id && model.lifecycle === 'managed')
      .map((model) => `${model.label} ${model.upstreamModel}`)
      .join(' ')}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )
  const added = settings.models.filter(
    (model) => model.installationId === installation?.id && model.lifecycle === 'managed',
  )
  const models = added.filter(
    (model) =>
      (!kind || model.mediaKind === kind) &&
      `${model.label} ${model.upstreamModel}`.toLowerCase().includes(modelSearch.trim().toLowerCase()),
  )
  const ready = added.filter(model => model.enabled && model.availability === 'available' &&
    model.runtimeReadiness === 'ready' && model.mediaKind !== 'unclassified')
  const stage = !installation || connectionDirty || installation.credentialState !== 'configured' ? 1
    : !added.length ? 2 : !ready.length ? 3 : 4
  const steps = zh ? ['选择厂商', '地址与密钥', '同步目录', '启用模型', '选择默认模型']
    : ['Provider', 'URL and key', 'Sync catalog', 'Enable models', 'Choose defaults']
  return (
    <div className="settings-provider-workspace" data-detail={detailOpen}>
      <aside ref={sidebarRef} className="settings-provider-sidebar">
        <input
          aria-label={copy.searchProviders}
          placeholder={copy.searchProviders}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {order.available && search.trim() ? <p className="settings-provider-order-hint">{language === 'zh' ? '清空搜索后排序' : 'Clear search to reorder'}</p> : null}
        {search.trim() && !providers.length && !officials.some(item => item.label.toLowerCase().includes(search.trim().toLowerCase())) && (
          <div className="provider-no-results">
            <output>{zh ? '没有匹配的厂商' : 'No matching providers'}</output>
            <button className="secondary-button" type="button" onClick={() => {
              setSearch('')
              sidebarRef.current?.querySelector('input')?.focus()
            }}>{zh ? '清空搜索' : 'Clear search'}</button>
          </div>
        )}
        <nav aria-label={copy.providerConfigurations}>
          <small>{copy.officialProviders}</small>
          {officials.map((item) => {
            const allInstances = (order.order.officialInstallationIds[item.id] ?? []).flatMap(id => settings.installations.filter(provider => provider.id === id))
            const providerMatch = item.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
            const instances = providerMatch
              ? allInstances
              : allInstances.filter((instance) => providers.includes(instance))
            if (search.trim() && !providerMatch && !instances.length) return null
            const expanded = search.trim() ? true : (expandedGroups[item.id] ?? false)
            return (
              <div key={item.id} className="settings-provider-group" data-provider-order-id={item.id}
                onDragOver={event => providerOrderOver(event, 'official', orderDrag, orderDisabled)}
                onDrop={event => providerOrderDrop(event, 'official', item.id, orderDrag, order.move, orderDisabled)}>
                <button
                  type="button"
                  title={item.label}
                  aria-pressed={officialId === item.id}
                  onClick={() => {
                    selectProvider(instances[0]?.id ?? `official:${item.id}`)
                    setExpandedGroups((current) => ({ ...current, [item.id]: true }))
                  }}
                >
                  <strong className="settings-provider-brand-name">
                    <OfficialProviderLogo vendorGroupId={item.vendorGroupId} />
                    <span>{item.label}</span>
                  </strong>
                </button>
                {sorting(item.id, 'official', item.label, order.order.officialDefinitionIds)}
                <button
                  className="settings-provider-group-add"
                  type="button"
                  aria-label={`${copy.newConfiguration} · ${item.label}`}
                  title={copy.newConfiguration}
                  disabled={settings.busy}
                  onClick={() => {
                    startConfiguration(item.id)
                    setExpandedGroups((current) => ({ ...current, [item.id]: true }))
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
                {allInstances.length ? (
                  <button
                    className="settings-provider-group-toggle"
                    type="button"
                    aria-label={`${language === 'zh' ? '展开或收起' : 'Expand or collapse'} ${item.label}`}
                    aria-expanded={expanded}
                    disabled={Boolean(search.trim())}
                    onClick={() => setExpandedGroups((current) => ({ ...current, [item.id]: !expanded }))}
                  >
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                ) : null}
                {expanded
                  ? instances.map((instance) => (
                    <div className="settings-provider-sort-row" key={instance.id} data-provider-order-id={instance.id}
                      onDragOver={event => providerOrderOver(event, `instance:${item.id}`, orderDrag, orderDisabled)}
                      onDrop={event => providerOrderDrop(event, `instance:${item.id}`, instance.id, orderDrag, order.move, orderDisabled)}>
                      {sorting(instance.id, `instance:${item.id}`, instance.label, order.order.officialInstallationIds[item.id] ?? [])}
                      <button
                        className="settings-provider-instance"
                        type="button"
                        key={instance.id}
                        ref={installation?.id === instance.id ? selectedInstanceRef : undefined}
                        aria-pressed={installation?.id === instance.id}
                        onClick={() => selectProvider(instance.id)}
                        title={instance.label}
                      >
                        <span>{instance.label}</span>
                      </button>
                    </div>
                    ))
                  : null}
              </div>
            )
          })}
          <small>{copy.thirdPartyProviders}</small>
          {order.order.customInstallationIds.flatMap(id => providers.filter(item => item.id === id))
            .map((item) => (
              <div className="settings-provider-sort-row" key={item.id} data-provider-order-id={item.id}
                onDragOver={event => providerOrderOver(event, 'custom', orderDrag, orderDisabled)}
                onDrop={event => providerOrderDrop(event, 'custom', item.id, orderDrag, order.move, orderDisabled)}>
                {sorting(item.id, 'custom', item.label, order.order.customInstallationIds)}
              <button
                type="button"
                key={item.id}
                aria-pressed={item.id === installation?.id}
                onClick={() => selectProvider(item.id)}
              >
                <strong>{item.label}</strong>
              </button>
              </div>
            ))}
        </nav>
        <button
          className="secondary-button"
          disabled={settings.busy}
          onClick={() => {
            setAddingSeedAudio(false)
            setAdding(true)
          }}
          type="button"
        >
          <Plus size={14} /> {copy.addProvider}
        </button>
      </aside>
      <section ref={detailRef} className="settings-provider-detail" aria-label={copy.providerConfigurations}>
        <button className="secondary-button provider-back" type="button" onClick={returnToProviders}>
          <ArrowLeft size={16} aria-hidden="true" />{zh ? '返回厂商列表' : 'Back to providers'}
        </button>
        <ol className="provider-steps" aria-label={zh ? '连接步骤' : 'Connection setup'}>
          {steps.map((step, index) => (
            <li key={step} aria-current={index === stage ? 'step' : undefined}>{index + 1}. {step}</li>
          ))}
        </ol>
        {installation ? (
          <>
            <header className="settings-provider-header">
              <div>
                <h3 className={installation.connectionKind === 'official' ? 'settings-provider-brand-name' : undefined}>
                  {installation.connectionKind === 'official' ? (
                    <OfficialProviderLogo vendorGroupId={installation.vendorGroupId} />
                  ) : null}
                  <span>{installation.label}</span>
                </h3>
                <small>{copy.credentialStates[installation.credentialState]}</small>
                <small>
                  {language === 'zh' ? '已配置服务：' : 'Configured services: '}
                  {definition?.serviceScopes?.find((scope) => scope.id === installation.serviceScope)?.label ??
                    installation.mediaKinds.map((kind) => copy.mediaKinds[kind]).join(' / ')}
                </small>
                {website ? (
                  <a href={website} target="_blank" rel="noreferrer">
                    {definition?.label} <ExternalLink size={14} aria-hidden="true" />
                  </a>
                ) : null}
              </div>
              <button
                type="button"
                className="secondary-button"
                aria-pressed={installation.enabled}
                disabled={settings.busy}
                onClick={() =>
                  void settings.run(() =>
                    publicApi.setProviderInstallationEnabled({
                      installationId: installation.id,
                      enabled: !installation.enabled,
                    }),
                  )
                }
              >
                <Power size={14} />
                <span className="selection-label">
                  {installation.enabled ? copy.disableProvider : copy.enableProvider}
                </span>
              </button>
              <ActionMenu
                iconOnly
                className="settings-provider-menu-trigger"
                label={copy.moreOptions}
                items={[
                  {
                    id: 'test',
                    label: copy.testConnection,
                    disabled: settings.busy || connectionDirty || !installation.enabled,
                    disabledReason: connectionDirty ? copy.unsavedConnection : !installation.enabled ? copy.enableProvider : undefined,
                    onSelect: () => setDialog('test'),
                  },
                  {
                    id: 'remove',
                    label: copy.removeProvider,
                    disabled: settings.busy,
                    danger: true,
                    onSelect: () => {
                      settings.clearOperationError()
                      setDialog('remove')
                    },
                  },
                ]}
              />
            </header>
            <ProviderForm
              language={language}
              copy={copy}
              publicApi={publicApi}
              settings={settings}
              installation={installation}
              savedDraft={drafts.current.get(installation.id)}
              onDraft={(draft) => {
                drafts.current.set(installation.id, draft)
              }}
              onDirty={setConnectionDirty}
              key={`${installation.id}:${draftRevision}`}
              onSaved={(id) => {
                drafts.current.delete(id)
                setDraftRevision((revision) => revision + 1)
                selectProvider(id)
              }}
              onCancel={() => {
                drafts.current.delete(installation.id)
                setDraftRevision((revision) => revision + 1)
              }}
            />
            {test && test.id === installation.id && !connectionDirty && (
              <output>{test.state === 'succeeded' ? copy.testSucceeded : test.state === 'failed' ? copy.testFailed
                : test.state === 'confirmation_required' ? copy.testConfirmationRequired : copy.testUnavailable}</output>
            )}
            {connectionDirty ? <output>{copy.unsavedConnection}</output> : null}
            {installation.providerDefinitionId === 'volcengine' && !installation.mediaKinds.includes('audio') ? (
              <div className="settings-form-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={settings.busy}
                  onClick={configureSeedAudio}
                >
                  {language === 'zh' ? '配置 Seed Audio 音频服务' : 'Configure Seed Audio service'}
                </button>
              </div>
            ) : null}
            <div className="provider-readiness">
              <div>
                <strong>{zh ? `已添加 ${added.length} 个，可用 ${ready.length} 个` : `${added.length} added, ${ready.length} ready`}</strong>
                <p>{zh ? '自动选用已启用的模型，调用可能产生费用。'
                  : 'Enabled models can be selected automatically. Calls may incur charges.'}</p>
              </div>
              {onChooseDefaults && ready.length > 0 && (
                <button className="secondary-button" type="button" disabled={settings.busy || connectionDirty}
                  onClick={onChooseDefaults}>{steps[4]}</button>
              )}
            </div>
            <header className="settings-provider-header">
              <h3>
                {copy.modelList} · {added.length}
              </h3>
              <div className="media-catalog-actions">
                <button
                  className="secondary-button"
                  disabled={settings.busy || connectionDirty}
                  type="button"
                  onClick={() => setDialog('preview')}
                >
                  <RefreshCw size={14} />
                  {copy.syncModels}
                </button>
                <button
                  className="secondary-button"
                  disabled={settings.busy || connectionDirty || !installation.enabled}
                  type="button"
                  onClick={() => setDialog('manual')}
                >
                  <Plus size={14} />
                  {copy.addModel}
                </button>
              </div>
            </header>
            {(added.length > 0 || modelSearch || kind) && <div className="settings-model-toolbar">
              <input
                aria-label={copy.searchModels}
                placeholder={copy.searchModels}
                type="search"
                value={modelSearch}
                onChange={(event) => setModelSearch(event.target.value)}
              />
              <SelectMenu
                ariaLabel={copy.mediaType}
                value={kind}
                onChange={setKind}
                options={[
                  { value: '', label: copy.allMediaTypes },
                  ...Object.entries(copy.mediaKinds).map(([value, label]) => ({ value, label })),
                ]}
              />
            </div>}
            {(modelSearch || kind) && !models.length && <button type="button" className="secondary-button"
              onClick={() => { setKind(''); setModelSearch('') }}>{zh ? '清除筛选' : 'Clear filters'}</button>}
            <div className="media-model-list">
              {models.length ? (
                models.map((model) => (
                  <MediaCatalogSettingsModelRow
                    key={model.id}
                    model={model}
                    copy={copy}
                    publicApi={publicApi}
                    settings={settings}
                    busy={settings.busy}
                    selected={false}
                    onSelectedChange={() => {}}
                    hideSelection
                  />
                ))
              ) : (
                <output className="media-model-empty">
                  {kind === 'audio' &&
                  installation.providerDefinitionId === 'volcengine' &&
                  !installation.mediaKinds.includes('audio')
                    ? language === 'zh'
                      ? '当前连接为 Ark，音频生成需配置 Seed Audio 服务。'
                      : 'This is an Ark connection. Configure Seed Audio for audio generation.'
                    : modelSearch || kind ? copy.noMatchingModels : copy.noModels}
                </output>
              )}
            </div>
          </>
        ) : definition ? (
          <>
            <header className="settings-provider-header">
              <div>
                <h3 className="settings-provider-brand-name">
                  <OfficialProviderLogo vendorGroupId={definition.vendorGroupId} />
                  <span>{definition.label}</span>
                </h3>
                <small>{copy.newConfiguration}</small>
                {website ? (
                  <a href={website} target="_blank" rel="noreferrer">
                    {definition.label} <ExternalLink size={14} aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            </header>
            <ProviderForm
              language={language}
              key={`${definition.id}:${draftRevision}`}
              copy={copy}
              publicApi={publicApi}
              settings={settings}
              fixedDefinition={definition}
              savedDraft={drafts.current.get(`new:${definition.id}`)}
              onDraft={(draft) => {
                drafts.current.set(`new:${definition.id}`, draft)
              }}
              onSaved={(id) => {
                drafts.current.delete(`new:${definition.id}`)
                drafts.current.delete(id)
                setDraftRevision((revision) => revision + 1)
                selectProvider(id)
              }}
              onCancel={() => {
                drafts.current.delete(`new:${definition.id}`)
                draftSession?.remove(`provider:new:${definition.id}:value`)
                draftSession?.setDirty(`provider:new:${definition.id}`, false)
                setNewOfficial('')
                if (navigation) navigation.newOfficial = ''
                setDraftRevision((value) => value + 1)
              }}
            />
            <p>{copy.previewHint}</p>
          </>
        ) : (
          <div className="media-model-empty">
            <p>{copy.noProviders}</p>
            <p>{copy.previewHint}</p>
          </div>
        )}
      </section>
      {adding ? (
        <ModalSurface
          open
          labelledBy={addTitleId}
          initialFocusRef={newProviderInputRef}
          backdropClassName="settings-dialog-backdrop"
          surfaceClassName="settings-dialog"
          onClose={() => {
            if (!settings.busy) setAdding(false)
          }}
        >
          <header className="settings-dialog-header">
            <h3 id={addTitleId}>{copy.addProvider}</h3>
            <button
              className="icon-button"
              aria-label={copy.cancelEdit}
              disabled={settings.busy}
              type="button"
              onClick={() => setAdding(false)}
            >
              <X size={16} />
            </button>
          </header>
          <ProviderForm
            language={language}
            inDialog
            {...(addingSeedAudio && definition
              ? { fixedDefinition: definition, initialServiceScope: 'volcengine.seed-audio' }
              : {})}
            nameInputRef={newProviderInputRef}
            copy={copy}
            publicApi={publicApi}
            settings={settings}
            onSaved={(id) => {
              selectProvider(id)
              setAdding(false)
            }}
            onCancel={() => setAdding(false)}
          />
        </ModalSurface>
      ) : null}
      {dialog === 'preview' && installation ? (
        <ProviderModelPreviewDialog
          initialKind={kind}
          language={language}
          onConfigureSeedAudio={configureSeedAudio}
          key={installation.id}
          copy={copy}
          publicApi={publicApi}
          settings={settings}
          {...(captureNotificationOperation ? { captureNotificationOperation } : {})}
          installationId={installation.id}
          onClose={() => setDialog(null)}
          {...(onOpenNetworkSettings
            ? {
                onOpenNetworkSettings: () => {
                  setDialog(null)
                  onOpenNetworkSettings()
                },
              }
            : {})}
        />
      ) : null}
      {dialog === 'manual' && installation ? (
        <ProviderManualModelDialog
          key={installation.id}
          copy={copy}
          publicApi={publicApi}
          settings={settings}
          {...(captureNotificationOperation ? { captureNotificationOperation } : {})}
          installationId={installation.id}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'test' && installation && (
        <ModalSurface open labelledBy={addTitleId} backdropClassName="settings-dialog-backdrop"
          surfaceClassName="settings-dialog" onClose={() => setDialog(null)}>
          <header className="settings-dialog-header"><h3 id={addTitleId}>{copy.testConnection} · {installation.label}</h3></header>
          <div className="settings-dialog-body">
            {zh ? '将通过已保存的连接测试各项服务，可能向厂商发送多次请求并产生费用。'
              : 'Testing the saved services may send multiple requests to the provider. Usage or charges may apply.'}
          </div>
          <footer className="settings-dialog-footer">
            <button className="secondary-button" type="button" onClick={() => setDialog(null)}>{copy.cancelEdit}</button>
            <button className="primary-button" type="button" disabled={settings.busy || connectionDirty || !installation.enabled}
              onClick={() => {
                setDialog(null)
                setTest(undefined)
                void settings.run(() => publicApi.testProviderInstallation({ installationId: installation.id }))
                  .then(result => { if (result) setTest({ id: installation.id, state: result.state }) })
              }}>{copy.testConnection}</button>
          </footer>
        </ModalSurface>
      )}
      {dialog === 'remove' && installation ? (
        <ProviderInstallationRemovalDialog
          key={installation.id}
          copy={copy}
          publicApi={publicApi}
          settings={settings}
          installation={installation}
          models={added}
          onClose={() => setDialog(null)}
          onRemoved={() =>
            selectProvider(
              installation.connectionKind === 'official' ? `official:${installation.providerDefinitionId}` : '',
            )
          }
        />
      ) : null}
    </div>
  )
}

import { FormSelect } from '../FormSelect'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import { DatabaseBackup, FileCheck2, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useEffect, useId, useState } from 'react'
import {
  GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS,
  type GenerationStorageMaintenanceIntegrity,
  type GenerationStorageMaintenancePublicSnapshot,
  type GenerationStorageMaintenanceRoot,
} from '../../../../shared/ipc/generationStorageMaintenance'
import type { VideoToolApi } from '../../../../shared/video'
import { formatDateTime, formatFileSize, formatNumber, getCopy, rendererErrorMessage } from '../../i18n'
import './generation-storage-maintenance.css'

type GenerationStorageMaintenanceSettingsPanelProps = Readonly<{
  api: VideoToolApi
  language: InterfaceLanguage
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
}>

const ROOTS: readonly GenerationStorageMaintenanceRoot[] = [
  'generated_results',
  'legacy_image_artifacts',
  'local_assets',
  'text_content',
]

export function GenerationStorageMaintenanceSettingsPanel({
  api,
  language,
  onError,
}: GenerationStorageMaintenanceSettingsPanelProps): JSX.Element {
  const t = getCopy(language).storage.generationMaintenance
  const fieldId = useId()
  const [snapshot, setSnapshot] = useState<GenerationStorageMaintenancePublicSnapshot | undefined>()
  const [selectedBackupId, setSelectedBackupId] = useState('')
  const [selectedRoot, setSelectedRoot] = useState<GenerationStorageMaintenanceRoot>('generated_results')
  const [selectedPlanId, setSelectedPlanId] = useState('')
  const [busy, setBusy] = useState(false)
  const [integrity, setIntegrity] = useState<GenerationStorageMaintenanceIntegrity>()

  const refresh = useCallback(async (): Promise<void> => {
    const next = await api.getGenerationStorageMaintenanceSnapshot()
    setSnapshot(next)
    setSelectedBackupId((current) => (next.backups.some((backup) => backup.backupId === current) ? current : ''))
    setSelectedPlanId((current) => (next.orphanPlans.some((plan) => plan.planId === current) ? current : ''))
  }, [api])

  useEffect(() => {
    void refresh().catch((error: unknown) => onError(rendererErrorMessage(error, language, 'storage.operation')))
  }, [language, onError, refresh])

  const run = async (operation: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await operation()
      await refresh()
    } catch (error) {
      onError(rendererErrorMessage(error, language, 'storage.operation'))
    } finally {
      setBusy(false)
    }
  }

  const available = snapshot?.available === true
  const disabled = busy || !available
  const storage = snapshot?.storage

  return (
    <section className="panel settings-panel generation-storage-maintenance-panel">
      <div className="panel-heading settings-panel-heading">
        <h2>{t.title}</h2>
        <button
          className="icon-button"
          disabled={busy}
          onClick={() => void run(refresh)}
          title={t.refresh}
          type="button"
        >
          <RefreshCw size={15} />
        </button>
      </div>
      <output className="settings-save-feedback" aria-live="polite">
        {snapshot === undefined
          ? t.loading
          : available
            ? `${t.available}: ${formatNumber(storage?.counts.runs ?? 0, language)} ${t.runs}`
            : t.unavailable}
      </output>
      {storage ? (
        <div className="generation-maintenance-facts">
          <label>
            <span>{t.schema}</span>
            <output>{storage.schemaVersion}</output>
          </label>
          <label>
            <span>{t.databaseSize}</span>
            <output>{formatFileSize(storage.databaseBytes, language)}</output>
          </label>
        </div>
      ) : null}
      <div className="generation-maintenance-actions">
        <button
          className="secondary-button"
          disabled={disabled}
          onClick={() =>
            void run(async () => {
              if (!window.confirm(t.confirmBackup)) return
              const backup = await api.createGenerationStorageBackup({
                confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
              })
              setSelectedBackupId(backup.backupId)
            })
          }
          type="button"
        >
          <DatabaseBackup size={15} />
          <span>{t.createBackup}</span>
        </button>
        <button
          className="secondary-button"
          disabled={disabled}
          onClick={() =>
            void run(async () => {
              setIntegrity(undefined)
              setIntegrity(await api.verifyActiveGenerationStorage())
            })
          }
          type="button"
        >
          <ShieldCheck size={15} />
          <span>{t.verify}</span>
        </button>
      </div>
      {integrity ? (
        <dl className="generation-maintenance-facts" aria-label={t.verify}>
          <div><dt>{t.databaseSize}</dt><dd>{formatFileSize(integrity.bytes, language)}</dd></div>
          <div><dt>{t.schema}</dt><dd>{integrity.schemaVersion}</dd></div>
        </dl>
      ) : null}
      <div className="generation-maintenance-group">
        <label htmlFor={`${fieldId}-backup`}>
          <span>{t.backup}</span>
          <FormSelect
            id={`${fieldId}-backup`}
            aria-label={t.backup}
            disabled={disabled || snapshot?.backups.length === 0}
            onChange={(event) => setSelectedBackupId(event.target.value)}
            value={selectedBackupId}
          >
            <option value="">{t.selectBackup}</option>
            {(snapshot?.backups ?? []).map((backup) => (
              <option key={backup.backupId} value={backup.backupId}>
                {formatDateTime(backup.createdAt, language)} · {formatFileSize(backup.bytes, language)}
              </option>
            ))}
          </FormSelect>
        </label>
        <div className="generation-maintenance-actions">
          <button
            className="secondary-button"
            disabled={disabled || !selectedBackupId}
            onClick={() =>
              void run(async () => {
                if (!window.confirm(t.confirmImport)) return
                await api.importGenerationStorageBackup({
                  backupId: selectedBackupId,
                  confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup,
                })
              })
            }
            type="button"
          >
            <FileCheck2 size={15} />
            <span>{t.importBackup}</span>
          </button>
        </div>
      </div>
      <div className="generation-maintenance-group">
        <label htmlFor={`${fieldId}-root`}>
          <span>{t.orphanRoot}</span>
          <FormSelect
            id={`${fieldId}-root`}
            aria-label={t.orphanRoot}
            disabled={disabled}
            onChange={(event) => setSelectedRoot(event.target.value as GenerationStorageMaintenanceRoot)}
            value={selectedRoot}
          >
            {ROOTS.map((root) => (
              <option key={root} value={root}>
                {t.roots[root]}
              </option>
            ))}
          </FormSelect>
        </label>
        <div className="generation-maintenance-actions">
          <button
            className="secondary-button"
            disabled={disabled}
            onClick={() =>
              void run(async () => {
                if (!window.confirm(t.confirmMark)) return
                const plan = await api.markGenerationStorageOrphans({
                  root: selectedRoot,
                  confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
                })
                setSelectedPlanId(plan.planId)
              })
            }
            type="button"
          >
            <FileCheck2 size={15} />
            <span>{t.markOrphans}</span>
          </button>
        </div>
      </div>
      <div className="generation-maintenance-group">
        <label htmlFor={`${fieldId}-plan`}>
          <span>{t.orphanPlan}</span>
          <FormSelect
            id={`${fieldId}-plan`}
            aria-label={t.orphanPlan}
            disabled={disabled || snapshot?.orphanPlans.length === 0}
            onChange={(event) => setSelectedPlanId(event.target.value)}
            value={selectedPlanId}
          >
            <option value="">{t.selectPlan}</option>
            {(snapshot?.orphanPlans ?? []).map((plan) => (
              <option key={plan.planId} value={plan.planId}>
                {t.roots[plan.root]} · {formatNumber(plan.candidateCount, language)} {t.candidates}
              </option>
            ))}
          </FormSelect>
        </label>
        <div className="generation-maintenance-actions">
          <button
            className="secondary-button danger-button"
            disabled={disabled || !selectedPlanId}
            onClick={() =>
              void run(async () => {
                if (!window.confirm(t.confirmSweep)) return
                await api.sweepGenerationStorageOrphans({
                  planId: selectedPlanId,
                  confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans,
                })
              })
            }
            type="button"
          >
            <Trash2 size={15} />
            <span>{t.sweepOrphans}</span>
          </button>
        </div>
      </div>
    </section>
  )
}

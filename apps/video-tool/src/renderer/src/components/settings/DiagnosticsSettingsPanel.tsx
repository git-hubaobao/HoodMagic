import type { InterfaceLanguage } from '@hoodmagic/storage'
import { Download, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import type { DiagnosticSnapshot } from '../../../../shared/ipc/diagnostics'
import type { VideoToolApi } from '../../../../shared/video'
import { getCopy } from '../../i18n'
import { diagnosticCopy, diagnosticLatency, diagnosticNumber, diagnosticState, diagnosticTime } from './DiagnosticsSettingsPanelPresentation'
import './diagnostics-settings.css'

type DiagnosticsSettingsPanelProps = Readonly<{
  api: VideoToolApi
  language: InterfaceLanguage
  /** Kept for settings API compatibility; diagnostic failures belong to the local panel. */
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
}>

export function DiagnosticsSettingsPanel({ api, language }: DiagnosticsSettingsPanelProps): JSX.Element {
  const t = getCopy(language).settings.diagnostics, c = diagnosticCopy(language)
  const [snapshot, setSnapshot] = useState<DiagnosticSnapshot>()
  const [busy, setBusy] = useState<'refresh' | 'export'>()
  const [status, setStatus] = useState<'refresh_failed' | 'export_failed' | 'cancelled' | 'exported'>()
  const lifetime = useRef({ generation: 0, live: false, busy: false })
  const refresh = useCallback(async () => {
    if (lifetime.current.busy) return
    const generation = lifetime.current.generation
    lifetime.current.busy = true
    setBusy('refresh'); setStatus(undefined)
    try {
      const next = await api.getDiagnosticSnapshot()
      if (lifetime.current.live && generation === lifetime.current.generation) setSnapshot(next)
    } catch {
      if (lifetime.current.live && generation === lifetime.current.generation) {
        setStatus('refresh_failed')
      }
    } finally {
      if (lifetime.current.live && generation === lifetime.current.generation) {
        lifetime.current.busy = false; setBusy(undefined)
      }
    }
  }, [api])
  useEffect(() => {
    lifetime.current = { generation: lifetime.current.generation + 1, live: true, busy: false }
    setSnapshot(undefined)
    void refresh()
    return () => { lifetime.current.live = false; lifetime.current.generation += 1 }
  }, [refresh])
  const exportBundle = async () => {
    if (lifetime.current.busy) return
    const generation = lifetime.current.generation
    lifetime.current.busy = true
    setBusy('export'); setStatus(undefined)
    try {
      const result = await api.exportDiagnosticBundle()
      if (!lifetime.current.live || generation !== lifetime.current.generation) return
      setStatus(result.cancelled ? 'cancelled' : 'exported')
    } catch {
      if (lifetime.current.live && generation === lifetime.current.generation) {
        setStatus('export_failed')
      }
    } finally {
      if (lifetime.current.live && generation === lifetime.current.generation) {
        lifetime.current.busy = false; setBusy(undefined)
      }
    }
  }
  useEffect(() => {
    if (status !== 'exported') return
    const timer = setTimeout(() => setStatus(undefined), 3000)
    return () => clearTimeout(timer)
  }, [status])
  const number = (value: number, digits = 0) => diagnosticNumber(value, language, digits)
  const state = (value: string) => diagnosticState(value, language)
  const time = (value?: string) => diagnosticTime(value, language)
  const terminalCount = snapshot?.metrics.terminalRuns.reduce((sum, item) => sum + item.count, 0) ?? 0
  return <section className="panel settings-panel diagnostics-settings" data-testid="diagnostics-settings" aria-busy={Boolean(busy)}>
    <header className="panel-heading settings-panel-heading diagnostics-heading">
      <div><h2>{t.title}</h2></div>
      <div className="toolbar-actions">
        <button className="secondary-button" disabled={Boolean(busy)} onClick={() => void refresh()} type="button"><RefreshCw aria-hidden="true" size={15} />{t.refresh}</button>
        <button className="primary-button" disabled={Boolean(busy)} onClick={() => void exportBundle()} type="button"><span className="action-label"><Download aria-hidden="true" size={15} />{t.export}</span></button>
      </div>
    </header>
    <p className="diagnostics-note"><strong>{t.privacy}</strong> · {t.privacyText}</p>
    {busy === 'export' ? <output>{language === 'zh' ? '正在导出诊断包…' : 'Exporting diagnostics…'}</output> : null}
    {status === 'exported' ? <output>{language === 'zh' ? '诊断包已保存到所选位置。' : 'Diagnostics saved to the selected location.'}</output> : null}
    {busy === 'refresh' ? <output>{t.loading}</output> : null}
    {status === 'refresh_failed' ? <p role="alert">{snapshot ? c.stale : t.loadFailed}</p> : null}
    {status === 'export_failed' ? <p role="alert">{t.exportFailed}</p> : null}
    {status === 'cancelled' ? <output>{c.cancelled}</output> : null}
    {snapshot ? <>
      <h3>{c.status}</h3>
      <dl className="diagnostics-status-grid">
        <div><dt>{t.app}</dt><dd>HoodMagic {snapshot.application.version} · {snapshot.application.packaged ? t.packaged : t.development}</dd></div>
        <div><dt>{t.system}</dt><dd>{snapshot.system.platform} {snapshot.system.release} · {snapshot.system.arch}</dd></div>
        <div><dt>{t.storage}</dt><dd>{state(snapshot.storage.generationMode)} · {snapshot.storage.writable ? t.readWrite : t.readOnly}</dd></div>
        <div><dt>{t.integrity}</dt><dd>{state(snapshot.storage.integrity)}<small>{time(snapshot.storage.lastCheckedAt)}</small></dd></div>
        <div><dt>{c.captured}</dt><dd>{time(snapshot.capturedAt)}</dd></div>
        <div><dt>{c.started}</dt><dd>{time(snapshot.metrics.startedAt)}</dd></div>
      </dl>
      <h3>{c.metrics}</h3>
      <dl className="diagnostics-metric-grid">
        {([
          [c.active, number(snapshot.metrics.registry.current.activeCount)],
          [c.running, number(snapshot.metrics.registry.current.runningCount)],
          [c.queued, number(snapshot.metrics.registry.current.queuedCount)],
          [c.orphan, number(snapshot.metrics.registry.current.orphanCount)],
          [c.terminal, terminalCount > 0 ? number(terminalCount) : c.noSamples],
          [c.heap, number(snapshot.metrics.process.heapUsedBytes / 1024 ** 2, 1)],
          [c.rss, number(snapshot.metrics.process.rssBytes / 1024 ** 2, 1)],
        ]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <h3>{c.connections}</h3>
      <p className="diagnostics-note">{c.connectionNote}</p>
      {snapshot.providers.length ? <ul className="diagnostics-connections">{snapshot.providers.map((provider) => <li key={provider.providerId}>
        <strong>{provider.name}</strong><span>{provider.enabled ? t.enabled : t.disabled}</span><span>{provider.credentialStatus === 'configured' ? t.configured : provider.credentialStatus === 'missing' ? t.missing : c.unknown}</span><span>{number(provider.modelCount)} {language === 'zh' ? '个模型' : 'models'}</span>
      </li>)}</ul> : <p className="diagnostics-note">{t.none}</p>}
      <details className="diagnostics-details"><summary>{c.latency}</summary>
        <div className="diagnostics-table-scroll"><table className="diagnostics-latency"><thead><tr><th scope="col">{c.stage}</th><th scope="col">{c.count}</th><th scope="col">{c.average}</th><th scope="col">{c.maximum}</th></tr></thead><tbody>
          {c.stages.map(([key, label]) => { const row = diagnosticLatency(snapshot.metrics.latency[key], language); return <tr key={key}><th scope="row">{label}</th><td>{row.count}</td><td>{row.average}</td><td>{row.maximum}</td></tr> })}
        </tbody></table></div>
        {terminalCount > 0 ? <ul className="diagnostics-terminal-runs">{snapshot.metrics.terminalRuns.map((entry) => <li key={JSON.stringify([entry.mediaKind, entry.outcome, entry.provider, entry.errorCode])}>{state(entry.mediaKind)} · {state(entry.outcome)} · {entry.provider} · {number(entry.count)}</li>)}</ul> : <p className="diagnostics-note">{c.noSamples}</p>}
      </details>
      <details className="diagnostics-details"><summary>{c.advanced}</summary><dl className="diagnostics-status-grid">
        <div><dt>{t.schema}</dt><dd>{snapshot.versions.dataSchema} / {snapshot.versions.workflowContract} / {snapshot.versions.providerContract}</dd></div>
        <div><dt>{c.recovery}</dt><dd>{state(snapshot.runtime.recovery)}</dd></div>
        <div><dt>{c.circuit}</dt><dd>{state(snapshot.runtime.circuit)}</dd></div>
        <div><dt>{t.crash}</dt><dd>{snapshot.crashMarker.present ? <>{state(snapshot.crashMarker.processType ?? '')} · {state(snapshot.crashMarker.kind ?? '')}<small>{time(snapshot.crashMarker.occurredAt)}</small></> : t.none}</dd></div>
      </dl></details>
    </> : null}
  </section>
}

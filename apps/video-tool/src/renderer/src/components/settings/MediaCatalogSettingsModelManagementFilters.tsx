import { SlidersHorizontal, X } from 'lucide-react'
import { useState } from 'react'
import { SelectMenu } from '../SelectMenu'
import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import type {
  ManagedModelAvailability,
  ManagedModelLifecycle,
  ManagedModelMediaKind,
  ProviderMediaKind,
} from './ProviderInstallationSettingsContracts'
import type { useProviderInstallationSettings } from './useProviderInstallationSettings'

const mediaKinds: readonly ProviderMediaKind[] = ['text', 'image', 'video', 'audio']
const availabilityStates: readonly ManagedModelAvailability[] = [
  'available',
  'missing_configuration',
  'not_supported',
  'withdrawn',
  'disabled',
  'retired',
]
const lifecycleStates: readonly ManagedModelLifecycle[] = ['candidate', 'managed', 'removed']

type Props = Readonly<{
  verifiedOnly: boolean
  verifiedLabel: string
  onVerifiedChange: (value: boolean) => void
  busy: boolean
  copy: MediaCatalogCopy
  installations: ReturnType<typeof useProviderInstallationSettings>['installations']
  kindFilter: ManagedModelMediaKind | ''
  lifecycleFilter: ManagedModelLifecycle | ''
  onKindFilterChange: (value: ManagedModelMediaKind | '') => void
  onLifecycleFilterChange: (value: ManagedModelLifecycle | '') => void
  onProviderFilterChange: (value: string) => void
  onSearchChange: (value: string) => void
  onStatusFilterChange: (value: ManagedModelAvailability | '') => void
  providerFilter: string
  search: string
  statusFilter: ManagedModelAvailability | ''
}>

export function MediaCatalogSettingsModelFilters({
  verifiedOnly,
  verifiedLabel,
  onVerifiedChange,
  busy,
  copy,
  installations,
  kindFilter,
  lifecycleFilter,
  onKindFilterChange,
  onLifecycleFilterChange,
  onProviderFilterChange,
  onSearchChange,
  onStatusFilterChange,
  providerFilter,
  search,
  statusFilter,
}: Props) {
  const [expanded, setExpanded] = useState(false)
  const activeCount = Number(verifiedOnly) + Number(Boolean(statusFilter)) + Number(Boolean(lifecycleFilter))
  return (
    <section className="media-model-filters" aria-label={copy.modelFilters}>
      <div className="media-model-filter-toolbar">
        <label className="media-model-filter-search">
          <span className="sr-only">{copy.searchModels}</span>
          <input
            aria-label={copy.searchModels}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={copy.searchModels}
            type="search"
            value={search}
          />
        </label>
        <div className="media-model-filter-provider">
          <SelectMenu
            ariaLabel={copy.providerConfigurations}
            disabled={busy}
            onChange={onProviderFilterChange}
            options={[
              { label: copy.allProviders, value: '' },
              ...installations.map((item) => ({ label: item.label, value: item.id })),
            ]}
            value={providerFilter}
          />
        </div>
        <div className="media-model-filter-kind">
          <SelectMenu
            ariaLabel={copy.mediaType}
            disabled={busy}
            onChange={(value) => onKindFilterChange(value as ManagedModelMediaKind | '')}
            options={[
              { label: copy.allMediaTypes, value: '' },
              ...mediaKinds.map((kind) => ({ label: copy.mediaKinds[kind], value: kind })),
              { label: copy.unclassifiedMediaKind, value: 'unclassified' },
            ]}
            value={kindFilter}
          />
        </div>
        <button
          type="button"
          className="secondary-button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <SlidersHorizontal aria-hidden="true" size={14} />
          {copy.moreModelFilters}
          {activeCount > 0 ? ` · ${activeCount}` : ''}
        </button>
      </div>
      {expanded ? (
        <div className="media-model-filter-advanced">
          <label className="media-model-selection" style={{ gridColumn: '1 / -1' }}>
            <input type="checkbox" checked={verifiedOnly} disabled={busy} onChange={event => onVerifiedChange(event.currentTarget.checked)} />
            {verifiedLabel}
          </label>
          <div className="field">
            <span>{copy.supportStatus}</span>
            <SelectMenu
              ariaLabel={copy.supportStatus}
              disabled={busy}
              onChange={(value) => onStatusFilterChange(value as ManagedModelAvailability | '')}
              options={[
                { label: copy.allStatuses, value: '' },
                ...availabilityStates.map((status) => ({ label: copy.modelAvailability[status], value: status })),
              ]}
              value={statusFilter}
            />
          </div>
          <div className="field">
            <span>{copy.modelLifecycle}</span>
            <SelectMenu
              ariaLabel={copy.modelLifecycle}
              disabled={busy}
              onChange={(value) => onLifecycleFilterChange(value as ManagedModelLifecycle | '')}
              options={[
                { label: copy.allStatuses, value: '' },
                ...lifecycleStates.map((state) => ({ label: copy.modelLifecycles[state], value: state })),
              ]}
              value={lifecycleFilter}
            />
          </div>
        </div>
      ) : null}
      {activeCount > 0 ? (
        <div className="media-model-filter-summary">
          {verifiedOnly && (
            <button type="button" className="media-model-filter-chip" disabled={busy} onClick={() => onVerifiedChange(false)}
              aria-label={`${copy.clearModelFilters}: ${verifiedLabel}`}>
              {verifiedLabel}<X aria-hidden="true" size={12} />
            </button>
          )}
          {statusFilter ? (
            <button
              type="button"
              className="media-model-filter-chip"
              disabled={busy}
              onClick={() => onStatusFilterChange('')}
              aria-label={`${copy.clearModelFilters}: ${copy.modelAvailability[statusFilter]}`}
            >
              {copy.modelAvailability[statusFilter]}
              <X aria-hidden="true" size={12} />
            </button>
          ) : null}
          {lifecycleFilter ? (
            <button
              type="button"
              className="media-model-filter-chip"
              disabled={busy}
              onClick={() => onLifecycleFilterChange('')}
              aria-label={`${copy.clearModelFilters}: ${copy.modelLifecycles[lifecycleFilter]}`}
            >
              {copy.modelLifecycles[lifecycleFilter]}
              <X aria-hidden="true" size={12} />
            </button>
          ) : null}
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              onVerifiedChange(false)
              onStatusFilterChange('')
              onLifecycleFilterChange('')
              onProviderFilterChange('')
              onKindFilterChange('')
              onSearchChange('')
            }}
          >
            {copy.clearModelFilters}
          </button>
        </div>
      ) : null}
    </section>
  )
}

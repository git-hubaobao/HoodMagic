import { Download, Eye, FileText, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { type JSX, useCallback, useEffect, useMemo, useState } from 'react'

import type { TextLibraryItemDto, TextLibraryItemSummary, VideoToolApi } from '../../../shared/video'
import { formatDateTime, rendererErrorMessage } from '../i18n'

export const filterTextLibraryAssetItems = (
  items: readonly TextLibraryItemSummary[],
  query: string,
): readonly TextLibraryItemSummary[] => {
  const normalized = query.trim().toLocaleLowerCase()
  if (!normalized) return items
  return items.filter(
    (item) =>
      item.title.toLocaleLowerCase().includes(normalized) || item.excerpt.toLocaleLowerCase().includes(normalized),
  )
}

const formatLabel = (format: TextLibraryItemSummary['format']): string =>
  format === 'text/markdown' ? 'Markdown' : 'Plain text'

/**
 * A first-class Asset Library category backed by the existing text-library
 * records.  It deliberately does not synthesize AssetItem values or extend
 * media AssetType: text remains its own Main-owned content domain.
 */
export const TextAssetLibraryPanel = ({
  api,
  language,
  onError,
  onToast,
}: Readonly<{
  api: Pick<
    VideoToolApi,
    'exportTextDocument' | 'getTextLibraryItem' | 'listTextLibraryItems' | 'removeTextLibraryItem'
  >
  language: 'en' | 'zh'
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
}>): JSX.Element => {
  const [items, setItems] = useState<readonly TextLibraryItemSummary[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | undefined>()
  const [preview, setPreview] = useState<TextLibraryItemDto | undefined>()
  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setItems(await api.listTextLibraryItems())
    } catch (error) {
      onError(rendererErrorMessage(error, language, 'assets.load'))
    } finally {
      setLoading(false)
    }
  }, [api, language, onError])
  useEffect(() => {
    void refresh()
  }, [refresh])
  const visibleItems = useMemo(() => filterTextLibraryAssetItems(items, query), [items, query])
  const openPreview = useCallback(
    async (item: TextLibraryItemSummary): Promise<void> => {
      setBusyId(item.id)
      try {
        const full = await api.getTextLibraryItem({ id: item.id })
        if (!full) throw new Error('Text-library item was not found.')
        setPreview(full)
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'assets.operation'))
      } finally {
        setBusyId(undefined)
      }
    },
    [api, language, onError],
  )
  const exportMarkdown = useCallback(
    async (item: TextLibraryItemSummary): Promise<void> => {
      setBusyId(item.id)
      try {
        const full = await api.getTextLibraryItem({ id: item.id })
        if (!full) throw new Error('Text-library item was not found.')
        const result = await api.exportTextDocument({ name: full.title, content: full.content, format: 'markdown' })
        if (!result.cancelled) onToast(language === 'zh' ? '已导出 Markdown 文件' : 'Markdown exported', undefined, 'success')
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'assets.operation'))
      } finally {
        setBusyId(undefined)
      }
    },
    [api, language, onError, onToast],
  )
  const remove = useCallback(
    async (item: TextLibraryItemSummary): Promise<void> => {
      setBusyId(item.id)
      try {
        await api.removeTextLibraryItem({ id: item.id })
        if (preview?.id === item.id) setPreview(undefined)
        await refresh()
        onToast(language === 'zh' ? '已删除文本素材' : 'Text item deleted', undefined, 'success')
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'assets.operation'))
      } finally {
        setBusyId(undefined)
      }
    },
    [api, language, onError, onToast, preview?.id, refresh],
  )
  const text =
    language === 'zh'
      ? {
          title: '文本',
          search: '搜索文本素材',
          refresh: '刷新',
          empty: '暂无文本素材',
          preview: '预览',
          remove: '删除',
          export: '导出 Markdown',
          characters: '字符',
          updated: '更新于',
          close: '关闭',
        }
      : {
          title: 'Text',
          search: 'Search text assets',
          refresh: 'Refresh',
          empty: 'No text assets yet',
          preview: 'Preview',
          remove: 'Delete',
          export: 'Export Markdown',
          characters: 'characters',
          updated: 'Updated',
          close: 'Close',
        }
  return (
    <section className="asset-main compact-asset-main text-asset-library" data-asset-library-category="text">
      <div className="asset-page-header">
        <div>
          <h2>{text.title}</h2>
          <span>
            {language === 'zh'
              ? '独立文本素材库；不作为图片、视频或音频资产伪装。'
              : 'Independent text assets; never disguised as media assets.'}
          </span>
        </div>
      </div>
      <div className="asset-toolbar compact-asset-toolbar">
        <div className="asset-search-box">
          <Search size={15} />
          <input onChange={(event) => setQuery(event.target.value)} placeholder={text.search} value={query} />
        </div>
        <button className="secondary-button" disabled={loading} onClick={() => void refresh()} type="button">
          <RefreshCw size={15} />
          <span>{text.refresh}</span>
        </button>
      </div>
      <div className="asset-library-content-scroll">
        <div
          className={
            visibleItems.length === 0
              ? 'asset-grid compact-asset-grid asset-grid-empty'
              : 'asset-grid compact-asset-grid'
          }
        >
          {visibleItems.length === 0 ? (
            <output className="asset-empty-state">
              <FileText size={34} />
              <strong>{loading ? (language === 'zh' ? '正在加载文本素材' : 'Loading text assets') : text.empty}</strong>
            </output>
          ) : (
            visibleItems.map((item) => (
              <article className="asset-card compact-asset-card text-asset-card" key={item.id}>
                <div className="asset-preview-frame text-asset-preview">
                  <FileText aria-hidden="true" size={30} />
                  <span className="asset-type text-asset-format">{formatLabel(item.format)}</span>
                </div>
                <div className="asset-card-meta">
                  <strong title={item.title}>{item.title}</strong>
                  <p className="text-asset-excerpt">{item.excerpt}</p>
                  <small>{`${item.characterCount.toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')} ${text.characters}`}</small>
                  <small>{`${text.updated} ${formatDateTime(item.updatedAt, language)}`}</small>
                </div>
                <div className="row-actions asset-card-actions">
                  <button
                    className="icon-button"
                    disabled={busyId === item.id}
                    onClick={() => void openPreview(item)}
                    title={text.preview}
                    type="button"
                  >
                    <Eye size={14} />
                  </button>
                  <button
                    className="icon-button"
                    disabled={busyId === item.id}
                    onClick={() => void exportMarkdown(item)}
                    title={text.export}
                    type="button"
                  >
                    <Download size={14} />
                  </button>
                  <button
                    className="icon-button danger-icon"
                    disabled={busyId === item.id}
                    onClick={() => void remove(item)}
                    title={text.remove}
                    type="button"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      </div>
      {preview ? (
        <section aria-label={preview.title} className="text-asset-preview-dialog" role="dialog">
          <header>
            <strong>{preview.title}</strong>
            <button className="icon-button" onClick={() => setPreview(undefined)} title={text.close} type="button">
              <X size={15} />
            </button>
          </header>
          <pre>{preview.content}</pre>
          <footer>
            <button className="secondary-button" onClick={() => void exportMarkdown(preview)} type="button">
              {text.export}
            </button>
          </footer>
        </section>
      ) : null}
    </section>
  )
}

import type { ImportedChatHistoryEntry } from '../../../../shared/creative/archive'

/** Foreign history has no retry/resume action: import never recreates a paid run. */
export function ImportedChatHistory({ entries, language }: { entries: readonly ImportedChatHistoryEntry[]; language: 'zh' | 'en' }) {
  if (!entries.length) return null
  return <section className="creative-imported-history" aria-label={language === 'zh' ? '导入的媒体历史' : 'Imported media history'}>
    <p className="text-muted">{entries.every(entry => !entry.foreignHistory) ? (language === 'zh' ? '采用的动画成果 · 原始媒体' : 'Adopted animation results · original media') : (language === 'zh' ? '导入的历史记录 · 只读原始媒体' : 'Imported history · original media, read only')}</p>
    {entries.map(entry => <article key={entry.id} style={{ paddingBlock: 12 }}>
      <p>{entry.prompt || (language === 'zh' ? '媒体成果' : 'Media result')}</p>
      <small>{new Date(entry.createdAt).toLocaleString()} · {entry.kind} · {entry.state}</small>
      {entry.outputs.map(output => <div key={output.id} style={{ marginBlock: 8 }}>
        {output.availability !== 'available' || !output.previewUrl ? <p>{language === 'zh' ? '原始文件未包含在档案中' : 'Original not included in the archive'}</p>
          : output.mediaKind === 'image' ? <img src={output.previewUrl} alt={output.name} style={{ maxWidth: '100%', maxHeight: 360, objectFit: 'contain' }} />
            : output.mediaKind === 'video' ? <video src={output.previewUrl} controls preload="metadata" style={{ maxWidth: '100%', maxHeight: 360 }} />
              : <audio src={output.previewUrl} controls preload="metadata" />}
      </div>)}
    </article>)}
  </section>
}

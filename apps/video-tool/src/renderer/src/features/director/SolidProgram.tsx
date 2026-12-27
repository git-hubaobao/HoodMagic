import { useState } from 'react'
import type { DirectorApi } from '../../../../shared/workbench/director'
import { directorText, type DirectorLanguage } from './directorUi'

import { templates } from '../../../../shared/workbench/solidTemplates'
const formats = ['glb','obj','stl','3mf','step','svg','png'] as const
type Format = typeof formats[number]
type Props = {
  api: Pick<DirectorApi, 'pickSolidAsset' | 'exportSolid'>
  language: DirectorLanguage
  source: string
  diagnostics: string | undefined
  working: boolean
  setWorking(value: boolean): void
  change(value: string): void
}

export function SolidProgram({api, language, source, diagnostics, working, setWorking, change}: Props) {
  const t = directorText(language)
  const [format,setFormat] = useState<Format>('glb')
  const [notice,setNotice] = useState('')
  const [error,setError] = useState('')
  const update = (value:string) => {
    setError('')
    setNotice('')
    change(value)
  }
  const run = async (action:'import'|'export') => {
    if (working) return
    setWorking(true)
    setNotice(action==='import' ? t('正在导入…','Importing…') : t('正在导出…','Exporting…'))
    setError('')
    try {
      if (action==='import') {
        const token = await api.pickSolidAsset()
        setNotice('')
        if (!token) return
        const next = source.trimEnd() + (source.trim() ? '\n' : '') + 'asset_' + token.slice(0,8) + ' = load("' + token + '")'
        if (next.length > 65536) throw new Error(t('导入后超出 65536 字符，请缩短表达式。','Shorten the expression before importing.'))
        update(next)
      } else {
        const saved = await api.exportSolid({source, format})
        setNotice(saved ? t('已导出 ','Exported ') + format.toUpperCase() : '')
      }
    } catch (reason) {
      setNotice('')
      setError(reason instanceof Error ? reason.message : t('操作失败，请重试。','Operation failed. Try again.'))
    } finally { setWorking(false) }
  }
  const compact = source.trimStart().startsWith('#compact')
  return <div className="solid-program">
    <div>
      <select disabled={working} aria-label={t('替换为模板','Replace with template')} value=""
        onChange={e => update(templates[Number(e.target.value)]!.source)}>
        <option value="" disabled>{t('替换为模板','Replace with template')}</option>
        {templates.map((item,i)=><option key={item.en} value={i}>{t(item.zh,item.en)}</option>)}
      </select>
      <button type="button" disabled={working || compact} onClick={()=>void run('import')}
        title={t('追加 GLB、OBJ 或 STL，最大 16 MB','Append GLB, OBJ or STL up to 16 MB')}>{t('导入模型','Import model')}</button>
    </div>
    <label>{t('建模表达式','Model expression')}
      <textarea value={source} readOnly={working} spellCheck={false} maxLength={65536}
        onChange={e=>update(e.target.value)} />
    </label>
    <small>{compact ? t('Compact 模式，切回 Pipe 后可导入。','Switch to Pipe to import.') :
      t('默认单位为米，Z 轴朝上。首行可用 #compact 切换语法。','Meters, Z up. Start with #compact for Compact syntax.')}</small>
    {diagnostics && <details>
      <summary>{t('模型诊断','Model diagnostics')}</summary>
      <pre>{diagnostics}</pre>
    </details>}
    <div>
      <select value={format} disabled={working} aria-label={t('导出格式','Export format')}
        onChange={e=>{setFormat(e.target.value as Format);setNotice('');setError('')}}>
        {formats.map(item=><option key={item} value={item}>{item.toUpperCase()}</option>)}
      </select>
      <button type="button" disabled={working || !source.trim()} onClick={()=>void run('export')}>{t('导出模型','Export model')}</button>
    </div>
    {notice && <span role="status">{notice}</span>}
    {error && <span role="alert">{error}</span>}
  </div>
}

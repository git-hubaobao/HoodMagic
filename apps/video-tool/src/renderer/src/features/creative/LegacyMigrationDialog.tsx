import { useEffect, useId, useRef, useState } from 'react'
import { Download, X } from 'lucide-react'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import type { LegacyCheck, LegacyMigrationRequest, LegacyView } from '../../../../shared/creative/legacyMigration'
import { ModalSurface } from '../../components/ModalSurface'
import './legacy-migration.css'

type Action = LegacyMigrationRequest['action']
const explanations: Record<string,[string,string]> = {
  changed: ['来源已变化或目标已存在，请重新预检并使用新文件名。','The source changed or the target exists. Check again and use a new name.'],
  missing: ['缺少原件、画板或数据库，请核对原目录。','An original, board or database is missing. Check the source folder.'],
  unsafe: ['请选择原始的离线 video-tool 目录，不能使用运行中的目录或链接。','Choose the original offline video-tool folder. Active folders and links are unavailable.'],
  offline: ['请先正常退出旧版应用，保留数据库及其日志文件。','Close the old app normally. Keep the database and all its journals.'],
  owner: ['归属冲突，相关资料保留在原目录。','Conflicting ownership. These records remain in the source.'],
  'copy-unavailable': ['副本已移走、损坏或被其他工程替换。请通过打开工程选择正确的副本，回退仍会保留现有文件。','The copy is missing, damaged or replaced. Select it via Open project. Rollback keeps existing files.'],
  'conflicting-board-owner': ['独立画板归属不唯一。','The standalone board has conflicting owners.'],
  'conflicting-chat-owner': ['历史对话归属不唯一。','The conversation has conflicting owners.'],
  'missing-project': ['找不到原工程。','Original project missing.'],
  'conflicting-book-owner': ['分镜本归属不唯一。','The storyboard has conflicting owners.'],
  'unresolved-board-node': ['无法转换画板节点，节点保留在原工作流。','A board node is preserved in the source workflow only.'],
  'unresolved-board-edge': ['无法核对画板连线，连线保留在原工作流。','A board connection cannot be verified and remains in the source.'],
  'unresolved-image-reference': ['无法核验草稿或历史配方引用的图片。','An image reference in a draft or saved recipe cannot be verified.'],
  'unresolved-video-reference': ['无法核验引用视频或参考帧。','A video or frame reference cannot be verified.'],
  'unresolved-document-reference': ['文档附件缺少可核验的本地原件。','A document attachment has no verifiable local original.'],
  'unresolved-session-reference': ['会话引用无法绑定到当前工程内的对象。','A session reference cannot be bound within this project.'],
  'unresolved-project-work': ['工作记录尚未结束或包含无法还原的内容。','A work record is unfinished or cannot be restored.'],
  'unresolved-project-link': ['工程关联对象缺失或归属未确认。','A linked object is missing or its owner cannot be verified.'],
  'unresolved-project-operation': ['旧操作的执行结果仍待核对。','The previous operation needs reconciliation.'],
  'unresolved-project-continuation': ['旧任务的续作记录无法安全转换。','The previous continuation cannot be migrated safely.'],
  'unresolved-project-document': ['文档类型或附件无法完整迁入。','A document or its attachments cannot be fully restored.'],
  'unresolved-storyboard-snapshot': ['分镜本历史快照保留在原库。','A storyboard snapshot remains in the source database.'],
  'unresolved-audio-draft': ['音频草稿缺少可核验的内容。','An audio draft cannot be verified.'],
  'unresolved-audio-message': ['音频记录不完整。','An audio record is incomplete.'],
  'unresolved-text-result': ['文字生成结果无法核验。','A text result cannot be verified.'],
  'missing-workspace-item': ['缺少原画板或对话记录。','A board or conversation is missing.'],
  'invalid-task': ['任务归属或类型不匹配。','Task ownership or type does not match.'],
  'missing-book': ['缺少已关联的分镜本。','A linked storyboard is missing.'],
  'review-book-access': ['无法确认分镜本的所属工程。','Storyboard ownership needs verification.'],
  cancelled: ['已停止。重新预检可核对发布状态。','Stopped. Check again to see publication status.'],
  space: ['可用空间不足，请改选保存位置。','Insufficient space. Choose another location.'],
  unsupported: ['存在无法安全转换的记录或依赖，未发布副本。','Some records or dependencies cannot be converted safely. No copy published.'],
  busy: ['仍有操作进行中。','Another operation is in progress.'],
  'unresolved-video-history': ['未找到可核验的本地视频成品。','No verifiable local video result.'],
  'unresolved-archived-media': ['原历史成品或其归属记录无法核验。','A historical original or its ownership record cannot be verified.'],
  'unresolved-audio-result': ['无法核验音频成品。','An audio result cannot be verified.'],
  'unresolved-audio-reference': ['无法核验音频参考原件。','An audio reference cannot be verified.'],
  'missing-image-candidate': ['缺少历史图片候选。','A historical image candidate is missing.'],
}
export function LegacyMigrationDialog({ language, api, onClose }: { language:'zh'|'en'; api: CreativeApi; onClose:()=>void }) {
  const c = (zh:string,en:string) => language === 'zh' ? zh : en
  const id = useId()
  const [list,setList] = useState<LegacyView>()
  const [toolExport,setToolExport] = useState('')
  const [disputedToken,setDisputedToken] = useState('')
  const [textExport,setTextExport] = useState('')
  const [token,setToken] = useState('')
  const [check,setCheck] = useState<LegacyCheck>()
  const [busy,setBusy] = useState<Action>()
  const [progress,setProgress] = useState<LegacyView['progress']>()
  const [error,setError] = useState('')
  const lock = useRef(false)
  const describe = (code:string) => explanations[code]?.[language==='zh'?0:1] ?? c('无法处理，请核对来源。','Cannot process. Check the source.') + ' (' + code + ')'
  const invoke = async (action:Action, key = token) => {
    const r = await api.creative({type:'legacyMigration',action, ...(key ? {token:key} : {})})
    if (!r.result || r.error) throw new Error('Migration unavailable')
    return r.result as LegacyView
  }
  useEffect(()=>{
    if (busy !== 'copy') return
    let disposed = false
    const timer = window.setInterval(()=>{ void invoke('progress').then(r=>{ if (!disposed) setProgress(r.progress) }).catch(()=>{}) },350)
    return ()=>{ disposed = true; window.clearInterval(timer) }
  },[busy,token])
  const run = async (action:Action,key = token) => {
    if (lock.current) return
    lock.current = true
    setError(''); setBusy(action); setProgress(undefined)
    if (action==='inspect') { setToken(key); setCheck(undefined) }
    try {
      const view = await invoke(action,key)
      if (view.cancelled) return
      if (view.error) { setError(describe(view.error)); return }
      if (view.choices) { setList(view); setToken(''); setCheck(undefined); setToolExport(''); setDisputedToken(''); setTextExport('') }
      if (view.extractedDisputedText) { setTextExport(view.extractedDisputedText); setDisputedToken('') }
      if (view.extractedTool) setToolExport(view.extractedTool)
      if (view.check) setCheck(view.check)
      if (action==='open') { await invoke('close'); onClose() }
    } catch { setError(c('未收到操作结果，请重新预检以核对副本。','No receipt. Check the source again to reconcile the copy.')) }
    finally { lock.current=false; setBusy(undefined) }
  }
  const close = ()=>{ if(!lock.current) { void invoke('close').catch(()=>{}); onClose() } }
  const summary = check && [c('画板','Boards')+' '+check.boards,c('只读资料','Read-only records')+' '+check.histories,
    c('已核验原件','Verified originals')+' '+check.originals+' ('+check.bytes.toLocaleString()+' B)', c('待核对','Pending')+' '+check.pending]
  return <ModalSurface portal open labelledBy={id} backdropClassName="" surfaceClassName="legacy-migration" onClose={close}>
    <header><h2 id={id}>{c('迁移旧版作品','Migrate older work')}</h2><button type="button" aria-label={c('关闭','Close')} disabled={!!busy} onClick={close}><X size={16}/></button></header>
    <section>
      <p>{c('退出旧版应用后，选择包含 data.json 和 generation-storage 的 video-tool 文件夹。原始资料保留在原处，旧任务不会重新提交。','Close the old app and select the video-tool folder containing data.json and generation-storage. Originals stay in place. No jobs will be resubmitted.')}</p>
      <button type="button" disabled={!!busy} data-migration="browse" onClick={()=>void run('browse')}>{c('选择旧目录…','Choose old folder…')}</button>
      {list?.retained?.map(row=><p key={row.reason}>{row.count} × {describe(row.reason)}</p>)}
      {!!list?.disputed?.length && <details className="legacy-disputed">
        <summary>{c('待确认的对话','Unassigned conversations')} · {list.disputed.length}</summary>
        <p>{c('仅导出所选对话的正文和历史版本。附件保留在原处，资料不归入任何工程。','Text and versions only. Attachments stay in place. No project is assigned.')}</p>
        {list.disputed.map(row=><div className="legacy-tool-row" key={row.token}>
          <label><input type="checkbox" disabled={!!busy} checked={disputedToken===row.token}
            onChange={e=>{setDisputedToken(e.target.checked?row.token:''); setTextExport('')}}/> {row.label}
            <small>{describe(row.issue)} {row.messages} {c('条消息','messages')}{row.hasDraft && c(' · 含草稿',' · Draft')}</small>
            {textExport===row.token && <small role="status">{c('已导出独立正文','Transcript exported')}</small>}
          </label>
        </div>)}
        <button type="button" data-migration="extract-disputed" disabled={!!busy || !disputedToken}
          onClick={()=>void run('extractDisputedText',disputedToken)}><Download size={14}/> {c('确认单独导出正文…','Export selected text separately…')}</button>
      </details>}
      {!!list?.sourceTools?.length && <details className="legacy-source-tools">
        <summary>{c('查看旧目录的专业工具作品','View tools in the source folder')}</summary>
        <p>{c('旧目录全部作品 · 仅核验通过的关联随工程迁入。只读摘要不含媒体、源码或完整编辑历史。',
          'All source works · Only verified links migrate. Read-only summaries omit media, code and full edit history.')}</p>
        {list.sourceTools.map(group=>{
          const [title,units]={storyboard:[c('分镜本','Storyboards'),c('行','rows')],director:[c('3D 导演台','3D Director'),c('镜头','shots')],
            editing:[c('视频剪辑','Video editing'),c('轨道','tracks')],animation:[c('动画','Animation'),c('帧','frames')]}[group.kind]
          return <details key={group.kind}>
            <summary>{title} · {group.count || '—'}</summary>
            {group.unreadable && <p>{c('无法完整读取目录，旧作品仍保留在原处。','Cannot fully read the index. Source files are retained.')}</p>}
            {group.records.map((r,i)=>{
              const label = c('导出只读摘要','Export read-only summary') + ' · ' + r.title + ' · ' + (r.suffix ?? '')
              return <div className="legacy-tool-row" key={r.token ?? i}>
                <span>{r.title} · r{r.revision} · {r.units} {units}{r.suffix && ' · ' + r.suffix}
                  {r.token === toolExport && <small role="status">{c('已导出只读摘要','Read-only summary exported')}</small>}
                  {!r.token && <small>{c('缺少有效标识，仅保留原件','Missing identity. Original retained.')}</small>}
                </span>
                {r.token && <button type="button" data-migration="extract-tool" disabled={!!busy} title={label}
                  aria-label={label} onClick={()=>void run('extractTool',r.token)}><Download size={16}/></button>}
              </div>
            })}
            {group.count>group.records.length && <p>{c('未展开','Not displayed')} · {group.count-group.records.length}</p>}
          </details>
        })}
      </details>}
      {list?.choices && <div className="legacy-choices">
        {!list.choices.length && <p>{c('未找到可选择的工程或独立资料。','No projects or independent records found.')}</p>}
        {list.choices.map(row=><button type="button" key={row.token} data-migration={row.kind} aria-pressed={row.token===token} disabled={!!busy} onClick={()=>void run('inspect',row.token)}>
          {row.kind==='project'?c('工程','Project'):row.kind==='board'?c('独立画板','Independent board'):c('独立资料','Independent records')} · {row.label}</button>)}
      </div>}
      {check && <div className="legacy-review" data-phase={check.phase}>
        <strong>{({ ready:c('预检通过，可复制','Ready to copy'),blocked:c('无法完整迁入，保留原件','Cannot migrate fully. Originals retained.'),
          prepared:c('上次复制中断，可以继续核对','Interrupted. Resume verification.'),published:c('副本已发布','Copy published'),
          original:c('已回退到只读来源，新工程及编辑仍保留','Returned to the read-only source. The new file and edits are retained.') })[check.phase]}</strong>
        <p>{summary?.join(' · ')}</p>
        {check.annotations.length>0 && <p>{c('来源记录','Source records')} · {check.annotations.map(record=>{
          const [key,count] = record.split(' × ')
          const name = ({link:c('关联','Links'),work:c('工作','Work'),document:c('文档','Documents'),operation:c('操作','Operations'),continuation:c('续作','Continuations')} as Record<string,string>)[key!]
          return name ? name + ' × ' + count : record
        }).join(' · ')}</p>}
        {Array.from(new Set(check.issues)).map(code=><p key={code}>{check.issues.filter(i=>i===code).length} × {describe(code)}</p>)}
        {!!check.preview.length && <details><summary>{c('只读正文节选','Read-only text excerpts')}</summary>{check.preview.map((line,i)=><p key={i}>{line}</p>)}</details>}
        {check.phase==='blocked' && !!check.partialDocuments && <p>{c('可提取对话正文','Recoverable conversations')} · {check.partialDocuments}</p>}
        {check.canExtract && <button type="button" data-migration="extract" disabled={!!busy} onClick={()=>void run('extract')}>{check.textOnly?c('仅提取可读正文…','Extract readable text only…'):check.phase==='blocked'?c('提取已核验内容（部分）…','Extract verified content (partial)…'):c('导出只读资料及原件…','Export read-only records and originals…')}</button>}
        {check.extracted!==undefined && <p role="status">{c('已提取原件','Originals extracted')} · {check.extracted}　{c('只读记录','Read-only records')} · {check.archiveDocuments ?? 0}</p>}
        {check.destination && <p>{check.destination}</p>}
        {check.phase==='published' && <p>{c('回退仅恢复旧资料的只读查看，不删除或覆盖任何工程。','Rollback returns to the read-only source. Both files and edits are kept.')}</p>}
      </div>}
      {busy && <p role="status">{busy==='copy' ? progress?.phase==='verifying'?c('正在核验工程及原件…','Verifying project and originals…'):c('正在复制…','Copying…') : c('正在处理…','Working…')}
        {busy==='copy' && <progress max={progress?.total ?? 1} value={progress?.total ? progress.bytes : undefined}/>}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    <footer>
      {busy==='copy' ? <button type="button" onClick={()=>void invoke('cancel').catch(()=>{})}>{c('停止复制','Stop copy')}</button> : <button type="button" disabled={!!busy} onClick={close}>{c('关闭','Close')}</button>}
      {check?.phase==='ready' && <button type="button" data-migration="destination" disabled={!!busy} onClick={()=>void run('destination')}>{c('选择保存位置…','Choose destination…')}</button>}
      {check?.destination && ['ready','prepared'].includes(check.phase) && <button type="button" data-migration="copy" className="primary-button" disabled={!!busy} onClick={()=>void run('copy')}>{check.phase==='prepared'?c('继续核对并迁入','Resume migration'):c('确认复制迁入','Confirm and copy')}</button>}
      {check?.phase==='published' && <><button type="button" data-migration="rollback" disabled={!!busy} onClick={()=>void run('rollback')}>{c('回退到旧资料','Return to source')}</button><button type="button" data-migration="open" className="primary-button" disabled={!!busy || check.unavailableCopy} onClick={()=>void run('open')}>{c('打开新工程','Open new project')}</button></>}
    </footer>
  </ModalSurface>
}

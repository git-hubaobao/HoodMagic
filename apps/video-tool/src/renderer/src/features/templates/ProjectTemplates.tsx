import { Download, FolderPlus, RefreshCw, Save, Upload } from 'lucide-react'
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CreativeApi, CreativeAssistantError } from '../../../../shared/creative/contracts'
import { creativeBridgeError, readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import type {
  ProjectTemplateRequest,
  ProjectTemplateResult,
  ProjectTemplateSummary,
} from '../../../../shared/creative/projectTemplate'
import './projectTemplates.css'

type Props = { api: CreativeApi; language: 'zh' | 'en' }
type Message = 'cancelled' | 'save' | 'import' | 'export' | 'instantiate'
const messages: Record<Message, [string, string]> = {
  cancelled: ['已取消。', 'Cancelled.'],
  save: ['已保存到本机模板库。', 'Saved to the local template library.'],
  import: ['模板已导入本机。', 'Template imported to this device.'],
  export: ['已导出 .hoodtemplate 文件。', 'Exported a .hoodtemplate file.'],
  instantiate: ['已打开新工程。', 'Opened the new project.'],
}

const count = (value: number) => Number.isSafeInteger(value) && value >= 0
function validResult(value: unknown): value is ProjectTemplateResult {
  const result = value as ProjectTemplateResult | undefined
  return (
    !!result &&
    Array.isArray(result.templates) &&
    (result.cancelled === undefined || typeof result.cancelled === 'boolean') &&
    (result.launched === undefined || typeof result.launched === 'boolean') &&
    !(result.cancelled && result.launched) &&
    result.templates.every(
      (item: ProjectTemplateSummary) =>
        item &&
        typeof item.id === 'string' &&
        item.id.trim() &&
        typeof item.title === 'string' &&
        item.title.trim() &&
        typeof item.createdAt === 'string' &&
        Number.isFinite(Date.parse(item.createdAt)) &&
        count(item.boards) &&
        count(item.documents) &&
        Array.isArray(item.missing) &&
        item.missing.every((entry) => typeof entry === 'string'),
    ) &&
    new Set(result.templates.map((item) => item.id)).size === result.templates.length
  )
}

// Switching template categories while a native picker is open must not launch a second one.
// Only rejoin the in-flight request on the same bridge. Never replay it on mount.
type Job = { request: ProjectTemplateRequest; response: ReturnType<CreativeApi['creative']> }
const writing = new WeakMap<CreativeApi, Job>()

export function ProjectTemplates({ api, language }: Props) {
  const zh = language === 'zh'
  const project = api.projectFileWindow === true
  const heading = useId(),
    privacy = useId()
  const [chooseExamples, setChooseExamples] = useState(false)
  const [title, setTitle] = useState('')
  const [items, setItems] = useState<ProjectTemplateResult['templates']>()
  const [notice, setNotice] = useState<Message>()
  const [targetId, setTargetId] = useState<string>()
  const [error, setError] = useState<{
    detail: CreativeAssistantError | undefined
    action: ProjectTemplateRequest['action']
  }>()
  const [pending, setPending] = useState<ProjectTemplateRequest>()
  const active = useRef<Job | null>(null)
  const composing = useRef(false)
  const trimmed = title.trim()
  const validTitle = !!trimmed && trimmed.length <= 200 && !/\p{Cc}/u.test(title)

  const run = useCallback(
    async (input: ProjectTemplateRequest) => {
      if (active.current || (input.action === 'save' && !project)) return
      const job = writing.get(api) ?? { request: input, response: Promise.resolve().then(() => api.creative(input)) }
      const { request } = job
      if (request.action !== 'list') writing.set(api, job)
      active.current = job
      setPending(request)
      setTargetId('id' in request ? request.id : undefined)
      setError(undefined)
      setNotice(undefined)
      try {
        const { result, error } = await job.response
        if (active.current !== job) return
        if (error) throw creativeBridgeError(error)
        if (!validResult(result)) throw new Error('Invalid template list')
        setItems(result.templates)
        if (result.cancelled) setNotice('cancelled')
        else if (request.action !== 'list') {
          if (request.action === 'instantiate' && !result.launched) throw new Error('Unconfirmed launch')
          if (request.action === 'save') {setTitle('');setChooseExamples(false)}
          setNotice(request.action)
        }
      } catch (cause) {
        if (active.current !== job) return
        if (request.action === 'list') setItems(undefined)
        setError({ detail: readCreativeBridgeError(cause), action: request.action })
      } finally {
        if (writing.get(api) === job) writing.delete(api)
        if (active.current === job) {
          active.current = null
          setPending(undefined)
        }
      }
    },
    [api, project],
  )
  useLayoutEffect(() => {
    setTitle('')
    setItems(undefined)
    composing.current = false
    void run({ type: 'projectTemplate', action: 'list' })
    return () => {
      active.current = null
    }
  }, [run])

  const refresh = zh ? '刷新本机模板' : 'Refresh local templates'
  const date = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' })
  const target = items?.find((item) => item.id === targetId)
  const feedback = (
    <>
      {pending && (
        <output>
          {pending.action === 'list'
            ? zh
              ? '正在读取本机模板…'
              : 'Loading local templates…'
            : zh
              ? '正在处理…'
              : 'Working…'}
        </output>
      )}
      {notice && <output>{messages[notice][zh ? 0 : 1]}</output>}
      {error && (
        <div role="alert" className="project-templates-row">
          <span>
            {error.detail
              ? zh
                ? error.detail.messageZh
                : error.detail.messageEn
              : error.action === 'list'
                ? zh
                  ? '无法读取本机模板。'
                  : 'Could not load local templates.'
                : zh
                  ? '操作结果未确认，请先刷新模板库并核对目标文件。'
                  : 'Result not confirmed. Refresh the library and check the destination file first.'}
          </span>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void run({ type: 'projectTemplate', action: 'list' })}
          >
            {zh ? '刷新列表' : 'Refresh list'}
          </button>
        </div>
      )}
    </>
  )
  return (
    <section className="templates-main project-templates" aria-labelledby={heading} lang={language}>
      <div className="project-templates-content">
        <header className="project-templates-row">
          <h2 id={heading}>{zh ? '本机整套模板' : 'Local project templates'}</h2>
          <button
            type="button"
            className="icon-button"
            title={refresh}
            aria-label={refresh}
            disabled={!!pending}
            onClick={() => void run({ type: 'projectTemplate', action: 'list' })}
          >
            <RefreshCw size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!!pending}
            onClick={() => void run({ type: 'projectTemplate', action: 'import', operationId: crypto.randomUUID() })}
          >
            <Upload size={14} aria-hidden />
            {zh ? '导入 .hoodtemplate' : 'Import .hoodtemplate'}
          </button>
        </header>
        <p id={privacy}>
          {zh
            ? '模板保留工程结构，不含历史记录和素材原件。工程简介和指令对模板使用者可见，分享前请检查敏感内容。'
            : 'Templates keep the project structure, not history or original media. Anyone using a template can read its brief and instructions. Check for sensitive content before sharing.'}
        </p>
        {project && (
          <form
            className="project-templates-row"
            onSubmit={(event) => {
              event.preventDefault()
              if (!composing.current && validTitle)
                void run({ type: 'projectTemplate', action: 'save', title: trimmed, ...(chooseExamples?{chooseExamples:true as const}:{}), operationId: crypto.randomUUID() })
            }}
          >
            <label className="text-input-label">
              <span className="text-input-label__text">{zh ? '模板名称' : 'Template name'}</span>
              <input
                value={title}
                maxLength={200}
                required
                readOnly={!!pending}
                aria-describedby={privacy}
                placeholder={zh ? '为当前工程的模板命名' : 'Name a template for this project'}
                onChange={(event) => setTitle(event.target.value)}
                onCompositionStart={() => {
                  composing.current = true
                }}
                onCompositionEnd={() => {
                  composing.current = false
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    (event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229)
                  )
                    event.preventDefault()
                }}
              />
            </label>
            <label><input type="checkbox" checked={chooseExamples} disabled={!!pending} onChange={e=>setChooseExamples(e.target.checked)}/>
              {zh?'另选公开示例图片（最多 4 张，每张 16 MiB）':'Choose public sample images (up to 4, 16 MiB each)'}</label>
            <button
              type="submit"
              className="primary-button"
              disabled={!!pending || !validTitle}
              aria-describedby={privacy}
            >
              <Save size={16} aria-hidden />
              {zh ? '保存为整套模板' : 'Save as project template'}
            </button>
          </form>
        )}
        {!target && feedback}
        {items?.length === 0 && !pending && !error && (
          <p>
            {zh
              ? '本机还没有整套模板。选择 .hoodtemplate 文件导入。'
              : 'No local project templates yet. Import a .hoodtemplate file to get started.'}
          </p>
        )}
        {!!items?.length && (
          <>
            <p>
              {zh
                ? '创建工程时请选择新的保存位置。新工程的改动不会写回模板。'
                : 'Choose a new save location when creating a project. Changes to the new project will not affect its template.'}
            </p>
            <ul className="project-templates-list">
              {items.map((item) => (
                <li key={item.id}>
                  <h3>{item.title}</h3>
                  <p>
                    {zh
                      ? `${item.boards} 个画板 · ${item.documents} 份作品`
                      : `Boards: ${item.boards} · Documents: ${item.documents}`}
                  </p>
                  <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
                  {!!item.examples && <small>{zh?`含 ${item.examples} 张公开示例图片`:`${item.examples} public sample images`}</small>}
                  {item.missing.length > 0 && (
                    <details>
                      <summary>
                        {zh ? `待补充（${item.missing.length}）` : `Missing items (${item.missing.length})`}
                      </summary>
                      <ul>
                        {item.missing.map((entry, index) => (
                          <li key={`${index}:${entry}`}>{entry}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <div className="project-templates-row">
                    <button
                      type="button"
                      className={project ? 'secondary-button' : 'primary-button'}
                      disabled={!!pending}
                      aria-label={`${zh ? '创建工程' : 'Create project'}: ${item.title}`}
                      onClick={() =>
                        void run({
                          type: 'projectTemplate',
                          action: 'instantiate',
                          id: item.id,
                          operationId: crypto.randomUUID(),
                        })
                      }
                    >
                      <FolderPlus size={16} aria-hidden />
                      {zh ? '创建工程' : 'Create project'}
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={!!pending}
                      aria-describedby={privacy}
                      aria-label={`${zh ? '导出' : 'Export'}: ${item.title}`}
                      onClick={() =>
                        void run({
                          type: 'projectTemplate',
                          action: 'export',
                          id: item.id,
                          operationId: crypto.randomUUID(),
                        })
                      }
                    >
                      <Download size={14} aria-hidden />
                      {zh ? '导出' : 'Export'}
                    </button>
                  </div>
                  {target === item && feedback}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}

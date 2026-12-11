'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')

async function runCreativeHarnessLifecyclePackagedAcceptance({ s, returnProjectId, output }) {
  fs.mkdirSync(output, { recursive: true })
  const report = { status: 'Running', evidenceClass: 'Unique packaged Windows App / production Main / isolated profile. Lifecycle controls use visible UI. Native Chat content is seeded through the public Main API to verify retention.', startedAt: new Date().toISOString(), checks: [] }
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  const button = pattern => s.page.getByRole('button', { name: pattern, exact: true })
  const read = () => s.snapshot()
  const click = (locator, label) => s.click(locator, 'project lifecycle: ' + label)
  let project, task, message
  const step = async (id, run) => { const row = { id, status: 'Running' }; report.checks.push(row); save(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { save() } }
  const context = async () => { if (!await s.page.locator('.creative-context').isVisible()) await click(button(/^(项目上下文|Project context)$/u), 'open context') }
  try {
    await s.setSize(1400, 1000)
    await click(s.page.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'open assistant')
    await s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    if (await s.page.locator('.creative-context').isVisible()) await click(s.page.locator('.creative-context').getByRole('button', { name: /^(关闭|Close)$/u, exact: true }), 'close old context')
    await step('create-throwaway-parent-and-native-content', async () => {
      const title = 'Lifecycle ' + randomUUID().slice(0, 8), before = await s.modelRequestCount()
      await click(button(/^(新建项目|New project)$/u).first(), 'new parent')
      await s.page.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill(title)
      await click(button(/^(建立项目|Create project)$/u), 'create parent')
      project = await waitFor(async () => (await read()).projects.find(item => item.value.title === title), 'lifecycle parent')
      await context(); await click(button(/^(Chat 任务|Chat task)$/u), 'create native child')
      task = await waitFor(async () => (await read()).tasks.find(item => item.projectId === project.id), 'lifecycle child')
      message = await s.page.evaluate(async workspaceItemId => window.videoTool.writeChatText({ operationId: crypto.randomUUID(), workspaceItemId, expectedRevision: 0, role: 'assistant', text: 'Retain native content and immutable version after parent deletion.' }), task.value.workspaceItemId)
      const messages = await s.page.evaluate(workspaceItemId => window.videoTool.listChatTextMessages({ workspaceItemId, limit: 100 }), task.value.workspaceItemId)
      message = messages.items[0]; assert(message); assert.equal(await s.modelRequestCount(), before)
      return { projectId: project.id, nativeTaskId: task.value.workspaceItemId, messageId: message.id, modelRequests: before }
    })
    await step('archive-trash-restore-without-submission', async () => {
      const before = await s.modelRequestCount(), identities = (await read()).sessions.filter(item => item.projectId === project.id).map(item => item.id)
      for (const [label, lifecycle] of [[/^(归档项目|Archive project)$/u, 'archived'], [/^(恢复项目|Restore project)$/u, 'active'], [/^(移到回收站|Move to trash)$/u, 'trashed'], [/^(恢复项目|Restore project)$/u, 'active'], [/^(移到回收站|Move to trash)$/u, 'trashed']]) {
        await click(button(label), lifecycle)
        await waitFor(async () => (await read()).projects.find(item => item.id === project.id)?.value.lifecycle === lifecycle, 'lifecycle ' + lifecycle)
      }
      const after = await read(); assert.deepEqual(after.sessions.filter(item => item.projectId === project.id).map(item => item.id), identities); assert.equal(await s.modelRequestCount(), before)
      return { identities, modelRequestsBefore: before, modelRequestsAfter: await s.modelRequestCount() }
    })
    await step('review-impact-confirm-delete-retain-native-history', async () => {
      await click(button(/^(永久删除项目|Delete project permanently)$/u), 'review deletion impact')
      const dialog = s.page.getByRole('alertdialog', { name: /^(永久删除创作项目|Permanently delete creative project)$/u, exact: true })
      await dialog.getByRole('checkbox').waitFor(); assert.equal(await dialog.getByRole('button', { name: /^(永久删除项目|Delete project permanently)$/u, exact: true }).isEnabled(), false)
      const impact = (await s.page.evaluate(projectId => window.videoTool.creative({ type: 'projectDeletionImpact', projectId }), project.id)).result
      assert.equal(impact.canDelete, true); assert(impact.detachedTasks.some(item => item.workspaceItemId === task.value.workspaceItemId))
      await dialog.getByRole('checkbox').check()
      await dialog.getByLabel(/^(输入项目名称以确认|Type the project name to confirm)$/u).fill(project.value.title)
      await s.page.screenshot({ path: path.join(output, 'reviewed-impact.png') })
      await click(dialog.getByRole('button', { name: /^(永久删除项目|Delete project permanently)$/u, exact: true }), 'confirm reviewed permanent deletion in isolated test project')
      await waitFor(async () => !(await read()).projects.some(item => item.id === project.id), 'deleted parent')
      const after = await read(), native = await s.page.evaluate(() => window.videoTool.getSessionState())
      assert(native.workspaceItems.some(item => item.id === task.value.workspaceItemId && item.kind === 'chat'))
      assert(!after.tasks.some(item => item.value.workspaceItemId === task.value.workspaceItemId && item.projectId))
      const retained = await s.page.evaluate(input => window.videoTool.getChatTextMessage(input), { workspaceItemId: task.value.workspaceItemId, messageId: message.id })
      assert.deepEqual(retained, message)
      const versions = await s.page.evaluate(input => window.videoTool.listChatTextVersions(input), { workspaceItemId: task.value.workspaceItemId, messageId: message.id })
      assert(versions.length)
      return { impact, retainedMessageId: retained.id, retainedRevision: retained.revision, retainedVersions: versions.length, detachedTaskId: task.value.workspaceItemId }
    })
    if (returnProjectId) {
      const parent = (await read()).projects.find(item => item.id === returnProjectId)
      if (parent) await click(s.page.locator('.creative-project-row').filter({ hasText: parent.value.title }), 'return to original mixed project')
    }
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await s.page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error }
  finally { report.finishedAt = new Date().toISOString(); save() }
  return report
}

module.exports = { runCreativeHarnessLifecyclePackagedAcceptance }

import { auditBridge, assertAudit as check, waitForAudit as wait, visibleAuditElement as visible, auditButton as button, nextPaint as paint } from '../../test-support/rendererAuditClient'
import { fixtureControl } from './uiOptimizationFixtures'
import { realClick, bounds, viewport, bounded, key, wheel, reveal, dismissTaskPanelOverlay, applyLightEnglishPreferences } from './uiOptimizationAuditHelpers'

export async function auditProjectStates() {
  const geometry: unknown[] = []
  const open = async (label = '工程') => {
    const opener = visible<HTMLElement>('.canvas-project-menu > button')!, before = bounds(visible('.workspace')!)
    await realClick(opener)
    const menu = visible<HTMLElement>('.project-command-menu')!
    check(!menu.querySelector('details'), 'Export history must be a direct command')
    await realClick(button(label === 'Projects' ? 'Export history' : '导出记录', menu))
    const panel = await wait(() => visible<HTMLElement>('.project-transfer-panel'), 'Project modal')
    await wait(() => visible('.project-transfer-records[aria-busy="false"]'), 'loaded transfer records')
    bounded(panel, 'Project modal', 11)
    check(JSON.stringify(before) === JSON.stringify(bounds(visible('.workspace')!)), 'Project modal moved workspace')
    check(document.querySelector<HTMLElement>('#root')!.inert, 'Project background is interactive')
    check(panel.contains(document.activeElement), 'Initial focus did not enter Project modal')
    return { opener, panel, before }
  }
  const close = async (panel: HTMLElement, opener: HTMLElement, label = '关闭') => {
    await realClick(button(label, panel))
    await wait(() => !visible('.project-transfer-panel'), 'closed Project modal')
    await wait(() => document.activeElement === opener, 'Project opener focus restored')
    check(!document.querySelector<HTMLElement>('#root')!.inert, 'Project background remained inert')
  }
  fixtureControl.manyRecords = true
  for (const size of [{ width: 1264, height: 781, zoom: 1 as const }, { width: 1329, height: 781, zoom: 1 as const }, { width: 980, height: 640, zoom: 1 as const }, { width: 1264, height: 781, zoom: 1.25 as const }, { width: 1264, height: 781, zoom: 1.5 as const }]) {
    await viewport(size.width, size.height, size.zoom)
    await dismissTaskPanelOverlay()
    const { opener, panel } = await open()
    const scroller = panel.querySelector<HTMLElement>('.project-transfer-body')!
    check(scroller.scrollHeight > scroller.clientHeight, 'Long records did not scroll internally')
    const header = bounds(panel.querySelector('header')!)
    await wheel(scroller, -450)
    await wait(() => scroller.scrollTop > 0, 'real wheel scrolls records')
    check(JSON.stringify(header) === JSON.stringify(bounds(panel.querySelector('header')!)), 'Header moved while internal records scroll')
    await wheel(scroller, 2000)
    await wait(() => scroller.scrollTop === 0, 'scroll back to records')
    const firstAvailable = panel.querySelector<HTMLElement>('.project-transfer-record:not([disabled])')!
    await reveal(scroller, firstAvailable)
    await realClick(firstAvailable)
    const importPanel = await wait(() => visible<HTMLElement>('[data-project-import]'), 'import inspection')
    bounded(panel, 'Long import panel', 11)
    const footer = importPanel.querySelector<HTMLElement>('.project-transfer-footer')!
    bounded(footer, 'Import actions')
    check(!importPanel.querySelector('input[type=checkbox]'), 'Project import restored a redundant consent checkbox')
    const recovery = button('查看补齐原件方法', importPanel), available = button('打开', importPanel)
    await reveal(scroller, recovery)
    await realClick(recovery)
    check(importPanel.textContent?.includes('来源画板补齐'), 'Recovery action omitted concrete repair guidance')
    check(!available.disabled, 'Explicit available-content action should be actionable after inspection')
    bounded(available, 'Available-content import action')
    geometry.push({ ...size, viewport: [innerWidth, innerHeight], panel: bounds(panel), recovery: bounds(recovery), footer: bounds(footer) })
    await auditBridge().capture(`project-import-${size.width}-${Math.round(size.zoom * 100)}`)
    await realClick(button('继续使用当前画板', importPanel))
    await close(panel, opener)
  }
  await viewport(1264, 781)
  fixtureControl.manyRecords = false
  fixtureControl.importFailure = true
  const errorCase = await open()
  await realClick(button('选择工程包', errorCase.panel))
  await wait(() => visible('.project-transfer-error'), 'inspection failure')
  fixtureControl.importFailure = false
  await realClick(button('重试', errorCase.panel))
  await wait(() => visible('[data-project-import]'), 'retry import')
  await realClick(button('继续使用当前画板', errorCase.panel))
  await close(errorCase.panel, errorCase.opener)
  fixtureControl.holdImport = true
  const busyCase = await open()
  await realClick(button('选择工程包', busyCase.panel))
  await wait(() => Boolean(fixtureControl.releaseImport), 'busy inspection')
  check(button('关闭', busyCase.panel).disabled, 'Busy project close should not abandon operation')
  await auditBridge().capture('project-busy')
  await realClick(button('取消操作', busyCase.panel))
  await wait(() => fixtureControl.calls.includes('cancelProjectTransfer'), 'cancel acknowledgement')
  fixtureControl.holdImport = false
  fixtureControl.releaseImport!()
  await wait(() => !button('关闭', busyCase.panel).disabled, 'inspection settles')
  check(!visible('[data-project-import]') || visible('[data-project-import]')!.textContent?.includes('已取消'), 'Cancelled inspection late response became actionable')
  await close(busyCase.panel, busyCase.opener)
  fixtureControl.manyRecords = true
  const exported = await open()
  const scroller = exported.panel.querySelector<HTMLElement>('.project-transfer-body')!
  const records = [...scroller.querySelectorAll<HTMLElement>('.project-transfer-record')]
  const exportRecord = records.at(-1)!
  await reveal(scroller, exportRecord)
  await realClick(exportRecord)
  const exportPanel = await wait(() => visible<HTMLElement>('[data-project-export]'), 'frozen export')
  check(!exportPanel.querySelector('input[type=checkbox]'), 'Partial export restored redundant consent checkbox')
  await reveal(scroller, button('导出', exportPanel))
  await realClick(button('导出', exportPanel))
  await wait(() => visible('.project-transfer-error', exportPanel), 'export failure')
  fixtureControl.exportFailure = false; fixtureControl.exportCancelled = true
  await realClick(button('导出', exportPanel))
  await wait(() => exportPanel.innerText.includes('已取消选择位置'), 'export chooser cancelled')
  await auditBridge().capture('project-export-cancelled')
  await realClick(button('关闭', exportPanel))
  await close(exported.panel, exported.opener)
  fixtureControl.listFailure = true
  const failed = await open()
  check(failed.panel.innerText.includes('导出记录暂时无法读取'), 'Transfer read failure falsely shows empty records')
  fixtureControl.listFailure = false
  await realClick(button('导出记录', failed.panel))
  await wait(() => visible('.project-transfer-record'), 'record retry')
  await key('Tab', true)
  check(failed.panel.contains(document.activeElement), 'Shift+Tab escaped Project focus trap')
  await key('Escape')
  await wait(() => !visible('.project-transfer-panel'), 'native Escape closes Projects')
  check(document.activeElement === failed.opener, 'Escape did not restore opener')
  await applyLightEnglishPreferences()
  await wait(() => visible('.canvas-project-menu > button')?.textContent?.trim() === 'Projects', 'English locale')
  await viewport(1264, 781, 1.5)
  const english = await open('Projects')
  await auditBridge().capture('project-light-en-150')
  await close(english.panel, english.opener, 'Close')
  await viewport(1264, 781)
  fixtureControl.manyRecords = false
  return geometry
}

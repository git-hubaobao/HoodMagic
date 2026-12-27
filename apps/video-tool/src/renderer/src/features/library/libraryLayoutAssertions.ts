import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { NotificationCard, NotificationHost } from '../../app/NotificationHost'
import { assertAudit, assertWithinViewport, nextPaint, waitForAudit } from '../../../../test-support/rendererAuditClient'

/** Shared by the focused library and complete AppShell browser scenarios. */
export function assertLibraryColumns(label: string): void {
  const root = document.querySelector<HTMLElement>('.workbench-library')!
  const sidebar = root.querySelector<HTMLElement>('.library-sidebar')!
  const content = root.querySelector<HTMLElement>('.library-content')!
  const heading = sidebar.querySelector<HTMLElement>('.workspace-page-heading')!
  const left = sidebar.getBoundingClientRect(), right = content.getBoundingClientRect(), page = root.getBoundingClientRect()
  assertWithinViewport(sidebar, `${label} source sidebar`)
  assertWithinViewport(content, `${label} content column`)
  assertAudit(Math.abs(left.top - page.top) < 1 && Math.abs(right.top - page.top) < 1, `${label}: columns must start at the top of the page`)
  assertAudit(Math.abs(left.bottom - page.bottom) < 1 && Math.abs(right.bottom - page.bottom) < 1, `${label}: both columns must fill the page height`)
  assertAudit(Math.abs(left.right - right.left) < 1, `${label}: columns have an unnecessary gap`)
  assertAudit(root.querySelectorAll('h1').length === 1 && Boolean(heading.querySelector('svg')), `${label}: missing page title and icon`)
  const title = getComputedStyle(heading.querySelector('h1')!)
  assertAudit(title.fontSize === '24px' && title.lineHeight === '32px' && title.fontWeight === '600',
    `${label}: expected workspace heading 24px/32px at 600, got ${title.fontSize}/${title.lineHeight} at ${title.fontWeight}`)
  const tabs = [...root.querySelectorAll<HTMLElement>('[data-library-tab]')]
  assertAudit(tabs.length === 3 && tabs.every((tab) => sidebar.contains(tab)), `${label}: all three sources belong to the left column`)
  tabs.forEach((tab, index) => {
    assertWithinViewport(tab, `${label} source ${index}`)
    if (index) assertAudit(tab.getBoundingClientRect().top >= tabs[index - 1]!.getBoundingClientRect().bottom, `${label}: source navigation must be vertical`)
  })
  const appBackground = getComputedStyle(root).backgroundColor
  const navigationBackground = document.documentElement.dataset.theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(25, 25, 25)'
  assertAudit(getComputedStyle(sidebar).backgroundColor === navigationBackground && navigationBackground !== appBackground, `${label}: source navigation needs its distinct theme surface`)
  assertAudit(getComputedStyle(content).backgroundColor === appBackground, `${label}: workspace must retain the app surface`)
  for (const surface of root.querySelectorAll<HTMLElement>('.library-folder-sidebar')) {
    const trash = surface.querySelector<HTMLElement>('.library-trash-nav')!
    const folders = surface.querySelector<HTMLElement>('.library-folder-nav')!
    assertAudit(!folders.contains(trash) && Math.abs(trash.getBoundingClientRect().bottom - surface.getBoundingClientRect().bottom) < 1, `${label}: trash must stay below the scrolling folder list`)
    const css = getComputedStyle(surface)
    assertAudit(css.backgroundColor === 'rgba(0, 0, 0, 0)' || css.backgroundColor === navigationBackground, `${label}: folder sidebar covers the navigation surface`)
  }
  for (const surface of root.querySelectorAll<HTMLElement>('.library-main,.library-portrait-surface,.portrait-library,.compact-asset-main')) {
    const css = getComputedStyle(surface)
    assertAudit(css.backgroundColor === 'rgba(0, 0, 0, 0)' || css.backgroundColor === appBackground, `${label}: content must retain the app surface`)
  }
  const portraitSidebar = root.querySelector<HTMLElement>('#portrait-library-groups')
  if (portraitSidebar) {
    assertAudit(sidebar.contains(portraitSidebar) && !content.contains(portraitSidebar), `${label}: portrait groups belong to the existing source column`)
    assertAudit(getComputedStyle(portraitSidebar).position !== 'absolute' && getComputedStyle(portraitSidebar).display !== 'none', `${label}: portrait groups must remain in the left-column flow`)
    const groupHeading = portraitSidebar.querySelector<HTMLElement>('.panel-heading h2')!
    const newGroup = portraitSidebar.querySelector<HTMLElement>('.compact-new-group')!
    assertAudit(groupHeading.getBoundingClientRect().bottom <= newGroup.getBoundingClientRect().top, `${label}: group heading overlaps the new-group field`)
    assertAudit(Math.abs(portraitSidebar.getBoundingClientRect().bottom - left.bottom + parseFloat(getComputedStyle(sidebar).paddingBottom)) < 2, `${label}: portrait groups do not fill the remaining source column`)
    const main = content.querySelector<HTMLElement>('.compact-asset-main')!
    assertAudit(main.getBoundingClientRect().left - right.left <= 16, `${label}: portrait content reserves an extra group column`)
    assertAudit(!root.querySelector('.portrait-groups-toggle'), `${label}: portrait groups must not create a second mobile navigation`)
  }
  for (const surface of [sidebar, content, ...root.querySelectorAll<HTMLElement>('.library-folder-sidebar,.library-main,.library-portrait-surface')]) {
    const css = getComputedStyle(surface)
    assertAudit(css.borderRadius === '0px' && css.boxShadow === 'none' && [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth].every((width) => width === '0px'), `${label}: columns must remain flat and borderless`)
  }
  for (const toolbar of root.querySelectorAll('.library-topbar,[data-notification-topbar]')) {
    assertAudit(content.contains(toolbar) && !sidebar.contains(toolbar), `${label}: full-height source sidebar must not reserve notification space`)
  }
  for (const control of root.querySelectorAll('.library-heading-actions,.library-search,.library-imports-toggle')) {
    assertAudit(content.contains(control), `${label}: actions and search belong to the right column`)
    assertWithinViewport(control, `${label} content control`)
  }
  assertAudit(root.scrollWidth <= root.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1, `${label}: horizontal page overflow`)
}

export async function assertLibraryNotificationClearance(): Promise<void> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(createElement(NotificationHost, null, createElement(NotificationCard, {
      message: '素材已保存 · Library layout notification',
      closeLabel: 'Dismiss layout notification',
      onDismiss: () => {},
    }))))
    const card = await waitForAudit(() => document.querySelector<HTMLElement>('.notification-card'), 'library notification')
    await nextPaint()
    const bars = [...document.querySelectorAll<HTMLElement>('.workbench-library [data-notification-topbar]')].filter((bar) => bar.getBoundingClientRect().height > 0)
    assertAudit(bars.length >= 2, 'Library must protect its heading and filter toolbar')
    const bottom = Math.max(...bars.map((bar) => bar.getBoundingClientRect().bottom))
    assertAudit(Math.abs(card.getBoundingClientRect().top - bottom - 12) < 1, 'Notification must sit below the right content toolbar, not the full-height sidebar')
    assertWithinViewport(card, 'library notification')
  } finally {
    root.unmount()
    host.remove()
  }
}

import { bindProjectWindow, isWaitingForParent } from '../projects/ProjectWindowHandoff'
import { placement } from './WindowPlacement'
import { installWindowCloseBarrier } from './ElectronWindowCloseBarrier'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'

import { app, BrowserWindow, screen } from 'electron'

import { installElectronWindowSecurityPolicy, type ElectronFullscreenPermissionOwner } from './ElectronWindowSecurityPolicy'
import { currentTheme, rememberWindow, trackElectronMainWindowAppearance, updateElectronMainWindowAppearance, windowAppearance } from './ElectronWindowAppearance'
import { WINDOW_FRAME_FULLSCREEN_CHANGED, type WindowAppearanceTheme } from '../../shared/windowAppearance'

const WINDOW_TITLE = 'HoodMagic'

const findExistingPath = (path: string): Promise<string | undefined> =>
  stat(path).then(
    () => path,
    () => undefined,
  )

const getWindowIconPath = async (mainModuleDirectory: string): Promise<string | undefined> => {
  const candidatePaths = app.isPackaged
    ? [join(process.resourcesPath, 'icon.ico'), join(process.resourcesPath, 'build', 'icon.ico')]
    : [join(app.getAppPath(), 'build', 'icon.ico'), join(mainModuleDirectory, '../../build/icon.ico')]

  return (await Promise.all(candidatePaths.map(findExistingPath))).find((candidatePath) => candidatePath !== undefined)
}

export const createElectronMainWindow = async (options: {
  mainModuleDirectory: string
  developmentRendererUrl?: string
  canFullscreenVideoPreview: (owner: ElectronFullscreenPermissionOwner) => boolean
  desktopPreferences?: import('@hoodmagic/storage').DesktopPreferences | undefined
  appearanceTheme: WindowAppearanceTheme
}): Promise<void> => {
  const preloadPath = join(options.mainModuleDirectory, '../preload/index.cjs')
  const packagedRendererPath = join(options.mainModuleDirectory, '../renderer/index.html')
  const windowIconPath = await getWindowIconPath(options.mainModuleDirectory)
  const isDev = options.developmentRendererUrl !== undefined
  updateElectronMainWindowAppearance(options.appearanceTheme, options.desktopPreferences)
  const appearance = windowAppearance(currentTheme())
  const layout = placement(screen,join(app.getPath('userData'),'window-placement.json'),rememberWindow)
  const themedTitleBar = process.platform === 'win32'
  const mainWindow = new BrowserWindow({
    ...layout.bounds,
    show: !isWaitingForParent(),
    title: WINDOW_TITLE,
    backgroundColor: appearance.color,
    ...(themedTitleBar ? { titleBarStyle: 'hidden' as const, titleBarOverlay: appearance } : {}),
    ...(windowIconPath ? { icon: windowIconPath } : {}),
    webPreferences: {
      zoomFactor: (options.desktopPreferences?.zoom ?? 100) / 100,
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [
        ...(app.commandLine.hasSwitch('hoodmagic-project') ? ['--hoodmagic-project-window'] : []),
        ...(themedTitleBar ? ['--hoodmagic-themed-titlebar'] : []),
        `--hoodmagic-window-theme=${currentTheme()}`,
      ],
    },
  })
  bindProjectWindow(mainWindow)
  layout.install(mainWindow, !isWaitingForParent())
  trackElectronMainWindowAppearance(mainWindow)
  let fullScreen = mainWindow.isFullScreen()
  const sendFullScreen = (value: boolean) => {
    fullScreen = value
    if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(WINDOW_FRAME_FULLSCREEN_CHANGED, fullScreen)
    }
  }
  // Windows emits these events before isFullScreen() reflects the transition.
  mainWindow.on('enter-full-screen', () => sendFullScreen(true))
  mainWindow.on('leave-full-screen', () => sendFullScreen(false))
  mainWindow.webContents.on('dom-ready', () => sendFullScreen(fullScreen))
  installElectronWindowSecurityPolicy(mainWindow.webContents, mainWindow.webContents.session, {
    ...(options.developmentRendererUrl ? { developmentRendererUrl: options.developmentRendererUrl } : {}),
    packagedRendererPath,
    production: !isDev,
    canFullscreenVideoPreview: options.canFullscreenVideoPreview,
  })
  installWindowCloseBarrier(mainWindow)
  mainWindow.removeMenu()
  mainWindow.setAutoHideMenuBar(true)
  mainWindow.setMenuBarVisibility(false)
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault()
    mainWindow.setTitle(WINDOW_TITLE)
  })

  if (options.developmentRendererUrl) {
    await mainWindow.loadURL(options.developmentRendererUrl)
    return
  }
  await mainWindow.loadFile(packagedRendererPath)
}

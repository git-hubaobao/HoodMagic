export const imageAspectOptions = ['smart', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '9:21'] as const
export const imageResolutionOptions = ['2k', '1k', '4k'] as const

// Only named combinations can be stored. Single printable keys belong to the draft.
const agentSendKeys = ['EnterOrCtrlEnter', 'Enter', 'Ctrl+Enter', 'Alt+Enter', 'Ctrl+Shift+Enter',
  'Alt+Shift+Enter', 'Ctrl+Alt+Enter', 'Ctrl+Alt+Shift+Enter',
  ...['Ctrl','Alt','Ctrl+Shift','Alt+Shift','Ctrl+Alt','Ctrl+Alt+Shift'].flatMap(modifier =>
    [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map(key => modifier + '+' + key)
  ).filter(key => !['Ctrl+A','Ctrl+C','Ctrl+V','Ctrl+X','Ctrl+Z','Ctrl+Y','Ctrl+S','Ctrl+W','Ctrl+R','Ctrl+Shift+Z'].includes(key)),
]

export const workspaceShortcutDefaults = {
  assistantKey: 'Ctrl+1', canvasKey: 'Ctrl+2', toolboxKey: 'Ctrl+Shift+T',
  assetsKey: 'Ctrl+3', templatesKey: 'Ctrl+4', tasksKey: 'Ctrl+Shift+J',
  settingsKey: 'Ctrl+,', providersKey: 'Ctrl+Shift+P', modelsKey: 'Ctrl+Shift+M',
  shortcutsKey: 'Ctrl+Shift+K',
} as const
export type WorkspaceShortcut = keyof typeof workspaceShortcutDefaults
export const workspaceShortcuts = Object.keys(workspaceShortcutDefaults) as WorkspaceShortcut[]
const workspaceOptions = Object.fromEntries(workspaceShortcuts.map(key => [
  key, [workspaceShortcutDefaults[key], 'None', 'Ctrl+,', ...agentSendKeys.filter(value => !value.includes('Enter'))],
])) as Record<WorkspaceShortcut, string[]>

/** Device choices only. Paths and provider data never enter preference receipts. */
const options = {
  followSystem: [false, true], zoom: [100, 90, 110, 125, 150], reducedMotion: [false, true],
  startup: ['home', 'restore'], rememberWindow: [true, false], rememberPanels: [true, false],
  notifyComplete: [false, true], notifyFailure: [false, true], notifyReview: [false, true], sound: [false, true],
  aspect: ['16:9', '9:16', '1:1'], resolution: [1080, 720], wheel: ['zoom', 'pan'],
  imageAspect: imageAspectOptions, imageResolution: imageResolutionOptions,
  ...workspaceOptions,
  agentSendKey: agentSendKeys,
  exportLocation: ['ask', 'last'],
} as const
export type DesktopPreferences = { [K in keyof typeof options]: typeof options[K][number] }
export const desktopDefaults = Object.freeze(Object.fromEntries(Object.entries(options).map(([key, values]) => [key, values[0]])) as DesktopPreferences)
export function parseDesktopPreferences(value: unknown): DesktopPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid desktop preferences.')
  for (const [key, choice] of Object.entries(value)) {
    if (!Object.hasOwn(options, key) || !(options[key as keyof DesktopPreferences] as readonly unknown[]).includes(choice)) throw new TypeError('Invalid desktop preference.')
  }
  const next = { ...desktopDefaults, ...value }
  // Older profiles could already use a newly introduced binding for sending.
  for (const key of workspaceShortcuts) {
    if (!Object.hasOwn(value, key) && key !== 'tasksKey' && key !== 'toolboxKey' &&
      (next[key] === next.agentSendKey || workspaceShortcuts.some(other => Object.hasOwn(value, other) && next[other] === next[key]))) {
      next[key] = 'None'
    }
  }
  const bindings = [next.agentSendKey, ...workspaceShortcuts.map(key => next[key])].filter(v => v !== 'None')
  if (new Set(bindings).size !== bindings.length) throw new TypeError('Duplicate desktop shortcut.')
  return next
}
export function sanitizeDesktopPreferences(value: unknown) {
  if (value === undefined) return undefined
  try { return parseDesktopPreferences(value) } catch { return undefined }
}

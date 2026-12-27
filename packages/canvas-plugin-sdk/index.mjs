export const apiVersion = 'hoodmagic.canvas.plugin/v1'
export const sdkVersion = '1.0.0'
export function requirePlugin(condition, message) {
  if (!condition) throw new Error(message)
}
const check = requirePlugin
export const record = (v) =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
export function exact(v, keys) {
  return record(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k))
}
export const validId = (v) =>
  typeof v === 'string' &&
  /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/.test(v) &&
  v.length <= 64 &&
  !/^(con|prn|aux|nul|com\d|lpt\d|constructor|prototype)(\.|$)/.test(v)
const str = (v, n = 160) => typeof v === 'string' && !!v.trim() && v.length <= n && !/[\x00-\x1f]/.test(v)
const label = (v) => exact(v, ['zh', 'en']) && str(v.zh, 60) && str(v.en, 60)
const list = (v) => Array.isArray(v) && v.length <= 32
const positive = (v) => Number.isSafeInteger(v) && v > 0
const version = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
export function compareVersions(a, b) {
  check(
    typeof a === 'string' && typeof b === 'string' && version.test(a) && version.test(b),
    'invalid semantic version',
  )
  const right = b.split('.')
  for (const [i, n] of a.split('.').entries()) if (+n !== +right[i]) return +n - +right[i]
  return 0
}
const groups = ['nodes', 'panels', 'toolbar', 'adapters', 'tools', 'generation']
const permissions = ['node.edit', 'asset.text.create', 'agent.read', 'agent.propose', 'generation.request']
export function validateManifest(m) {
  check(
    exact(m, [
      'id',
      'name',
      'description',
      'version',
      'apiVersion',
      'compatibility',
      'entry',
      'permissions',
      'contributes',
    ]),
    'invalid plugin.json',
  )
  check(validId(m.id) && str(m.name) && str(m.description, 500), 'invalid plugin identity')
  compareVersions(m.version, m.version)
  check(
    m.apiVersion === apiVersion &&
      exact(m.compatibility, ['min', 'before']) &&
      compareVersions(m.compatibility.min, sdkVersion) <= 0 &&
      compareVersions(sdkVersion, m.compatibility.before) < 0,
    'incompatible API version',
  )
  check(
    (exact(m.entry, ['client']) || (exact(m.entry, ['client', 'main']) && m.entry.main === 'dist/main.js')) &&
      m.entry.client === 'dist/client.js',
    'invalid entry',
  )
  check(
    list(m.permissions) &&
      new Set(m.permissions).size === m.permissions.length &&
      m.permissions.every((p) => permissions.includes(p)),
    'permission denied',
  )
  check(
    exact(m.contributes, groups) &&
      groups.every(
        (g) =>
          list(m.contributes[g]) &&
          m.contributes[g].every(validId) &&
          new Set(m.contributes[g]).size === m.contributes[g].length,
      ),
    'invalid contributions',
  )
  return m
}

export function registerNodeType(v) {
  check(
    exact(v, [
      'id',
      'title',
      'ports',
      'size',
      'renderer',
      'inspector',
      'serializer',
      'schemaVersion',
      'schema',
      'migrations',
    ]) &&
      validId(v.id) &&
      label(v.title),
    'invalid node',
  )
  check(
    exact(v.size, ['width', 'height']) &&
      positive(v.size.width) &&
      positive(v.size.height) &&
      v.size.width >= 300 &&
      v.size.width <= 600 &&
      v.size.height >= 220 &&
      v.size.height <= 600,
    'invalid size',
  )
  check(
    list(v.ports) &&
      v.ports.length === 1 &&
      v.ports.every(
        (p) => exact(p, ['id', 'direction', 'kind']) && p.id === 'text' && p.direction === 'out' && p.kind === 'text',
      ),
    'undeclared or unsupported port',
  )
  check(
    exact(v.renderer, ['kind', 'port']) &&
      v.renderer.kind === 'text' &&
      v.renderer.port === 'text' &&
      validId(v.inspector) &&
      v.serializer === 'json',
    'invalid renderer or undeclared port',
  )
  check(
    positive(v.schemaVersion) &&
      exact(v.schema, ['type', 'properties', 'required', 'additionalProperties']) &&
      v.schema.type === 'object' &&
      v.schema.additionalProperties === false &&
      exact(v.schema.properties, ['text']) &&
      exact(v.schema.properties.text, ['type', 'maxLength']) &&
      v.schema.properties.text.type === 'string' &&
      positive(v.schema.properties.text.maxLength) &&
      v.schema.properties.text.maxLength <= 20000 &&
      Array.isArray(v.schema.required) &&
      v.schema.required.length === 1 &&
      v.schema.required[0] === 'text',
    'invalid node schema',
  )
  check(
    list(v.migrations) &&
      v.migrations.length === v.schemaVersion - 1 &&
      v.migrations.every(
        (step, i) =>
          exact(step, ['from', 'rename']) &&
          step.from === i + 1 &&
          exact(step.rename, ['from', 'to']) &&
          validId(step.rename.from) &&
          validId(step.rename.to),
      ),
    'missing migration',
  )
  return v
}
export function registerPanel(v) {
  check(
    exact(v, ['id', 'location', 'title', 'field']) &&
      validId(v.id) &&
      ['inspector', 'sidebar', 'settings'].includes(v.location) &&
      label(v.title) &&
      v.field === 'text',
    'invalid panel',
  )
  return v
}
export function registerToolbarAction(v) {
  check(
    exact(v, ['id', 'node', 'label', 'icon', 'permission', 'command', 'undo']) &&
      validId(v.id) &&
      validId(v.node) &&
      label(v.label) &&
      ((v.command === 'reset' && v.icon === 'rotate-ccw' && v.permission === 'node.edit') ||
        (v.command === 'publish' && v.icon === 'library' && v.permission === 'asset.text.create')) &&
      v.undo === 'node',
    'invalid toolbar action',
  )
  return v
}
export function registerAssetAdapter(v) {
  check(
    exact(v, ['id', 'node', 'port', 'kind', 'preview', 'import', 'export', 'original']) &&
      validId(v.id) &&
      validId(v.node) &&
      v.kind === 'text' &&
      v.preview === 'plain' &&
      v.import === 'managed' &&
      v.export === 'managed' &&
      v.original === 'sha256',
    'invalid asset adapter',
  )
  check(v.port === 'text', 'undeclared port')
  return v
}
export function registerAgentTool(v) {
  check(
    exact(v, ['id', 'node', 'mode', 'permission', 'approval', 'target', 'inputSchema']) &&
      validId(v.id) &&
      validId(v.node) &&
      label(v.approval) &&
      v.target === 'selected-node' &&
      ((v.mode === 'read' && v.permission === 'agent.read') ||
        (v.mode === 'propose' && v.permission === 'agent.propose')),
    'invalid Agent tool',
  )
  const schema = v.inputSchema
  check(
    exact(schema, ['type', 'properties', 'additionalProperties', 'required']) &&
      schema.type === 'object' &&
      schema.additionalProperties === false &&
      Array.isArray(schema.required) &&
      (v.mode === 'read'
        ? exact(schema.properties, []) && !schema.required.length
        : exact(schema.properties, ['text']) &&
          exact(schema.properties.text, ['type']) &&
          schema.properties.text.type === 'string' &&
          schema.required.length === 1 &&
          schema.required[0] === 'text'),
    'invalid Agent schema',
  )
  return v
}
export function registerGenerationCapability(v) {
  check(
    exact(v, ['id', 'node', 'permission', 'capability', 'approval']) &&
      validId(v.id) &&
      validId(v.node) &&
      v.permission === 'generation.request' &&
      ['text-to-image', 'text-to-video', 'image-to-video'].includes(v.capability) &&
      label(v.approval),
    'invalid generation capability',
  )
  return v
}
export function definePlugin(manifest, contributions) {
  const m = validateManifest(manifest)
  check(exact(contributions, groups), 'invalid registration')
  const validators = [
    registerNodeType,
    registerPanel,
    registerToolbarAction,
    registerAssetAdapter,
    registerAgentTool,
    registerGenerationCapability,
  ]
  const used = new Set()
  for (const [index, group] of groups.entries()) {
    const items = contributions[group]
    check(list(items) && items.length === m.contributes[group].length, 'missing registration: ' + group)
    for (const [i, item] of items.entries()) {
      validators[index](item)
      check(m.contributes[group][i] === item.id, 'undeclared registration: ' + group)
      if (item.node) check(m.contributes.nodes.includes(item.node), 'undeclared node')
      if (item.permission) used.add(item.permission)
    }
  }
  const { nodes, panels, adapters, toolbar, tools } = contributions
  if (nodes.length) used.add('node.edit')
  if (adapters.length) used.add('asset.text.create')
  for (const n of nodes) {
    check(
      panels.some((p) => p.id === n.inspector && p.location === 'inspector'),
      'missing inspector',
    )
    const migrated = migrate(n, { version: 1, fields: { [n.migrations[0]?.rename.from ?? 'text']: '' }, assets: [] })
    check(migrated.fields.text === '', 'invalid migration chain')
  }
  for (const a of toolbar)
    if (a.command === 'publish')
      check(
        adapters.some((x) => x.node === a.node),
        'missing asset adapter',
      )
  check(used.size === m.permissions.length && m.permissions.every((p) => used.has(p)), 'permission mismatch')
  check(nodes.length || panels.length || tools.length, 'empty plugin')
  for (const panel of panels)
    check(
      nodes.some((n) => n.inspector === panel.id),
      'panel requires a supported node inspector',
    )
  return { manifest: m, ...contributions }
}
export function managedAsset(v) {
  check(
    exact(v, ['contentId', 'version', 'sha256']) &&
      positive(v.version) &&
      typeof v.sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(v.sha256) &&
      v.contentId === v.sha256 + '.txt',
    'invalid managed original',
  )
  return v
}
export function migrate(node, state) {
  check(
    exact(state, ['version', 'fields', 'assets']) &&
      positive(state.version) &&
      state.version <= node.schemaVersion &&
      list(state.assets),
    'unsupported data version',
  )
  let fields = state.fields
  for (const step of node.migrations.slice(state.version - 1)) {
    check(exact(fields, [step.rename.from]), 'migration failed')
    fields = { [step.rename.to]: fields[step.rename.from] }
  }
  check(
    exact(fields, ['text']) &&
      typeof fields.text === 'string' &&
      fields.text.length <= node.schema.properties.text.maxLength,
    'invalid fields',
  )
  return { version: node.schemaVersion, fields: { text: fields.text }, assets: state.assets.map(managedAsset) }
}
export function serializeNode(plugin, nodeId, state) {
  const node = plugin.nodes.find((n) => n.id === nodeId)
  check(node, 'unknown node')
  const value = migrate(node, state)
  return { pluginId: plugin.manifest.id, nodeId, ...value }
}
export function resolveNode(plugins, raw, text) {
  try {
    const plugin = plugins.find((p) => p.manifest.id === raw.pluginId)
    const node = plugin?.nodes.find((n) => n.id === raw.nodeId)
    check(node, 'plugin unavailable')
    const data = serializeNode(plugin, node.id, { version: raw.version, fields: raw.fields, assets: raw.assets })
    if (text !== undefined) data.fields.text = text
    const checked = serializeNode(plugin, node.id, { version: data.version, fields: data.fields, assets: data.assets })
    return { kind: 'ready', plugin, node, data: checked }
  } catch {
    return { kind: 'unknown', raw }
  }
}

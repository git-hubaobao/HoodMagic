'use strict'
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../..')
const evidence = path.join(root, 'output/storyboard-ui-implementation-20261017/actual-app')
const file = path.resolve(root, process.argv[2] || '')
const part = path.relative(evidence, file)
if (!part || part.startsWith('..') || path.isAbsolute(part) || path.basename(file) !== 'report.json') throw Error('Expected this audit report in its evidence directory')
const r = JSON.parse(fs.readFileSync(file, 'utf8'))
const s = {
  status: r.status, counts: r.counts,
  observations: r.observations.map(x => ({ id: x.id, status: x.status, ux: x.ux, reason: x.reason,
    capture: x.capture || x.detail?.capture, dom: x.detail?.dom })),
  error: r.error, consoleErrors: r.consoleErrors, network: r.network, termination: r.termination,
  captures: r.captures?.map(x => ({ name: x.name, file: x.file })),
}
const target = path.join(path.dirname(file), 'case-summary.json')
fs.writeFileSync(target, JSON.stringify(s, null, 2))
console.log(JSON.stringify({ file: path.relative(root, target), bytes: fs.statSync(target).size, status: s.status, counts: s.counts }))

'use strict'
function actualCaseStatus(observations) {
  if (!Array.isArray(observations) || observations.length === 0) return 'Blocked'
  if (observations.some(row => row.status === 'Failed')) return 'Failed'
  if (observations.some(row => row.status === 'Blocked' || !['Passed', 'Unrun'].includes(row.status))) return 'Blocked'
  return observations.some(row => row.status === 'Passed') ? 'Passed' : 'Unrun'
}
module.exports = { actualCaseStatus }

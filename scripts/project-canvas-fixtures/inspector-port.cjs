'use strict'
const net = require('node:net')
// The driver discovers the inspector via fetch, which blocks ports including
// 6000 even on loopback. Windows may assign one of those to listen(0).
async function inspectorPort() {
  for (let i = 0; i < 16; i++) {
    const server = net.createServer()
    await new Promise((resolve, reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve))
    const port = server.address().port
    await new Promise(resolve => server.close(resolve))
    if (port > 1024 && ![1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080].includes(port)) return port
  }
  throw new Error('No suitable local inspector port')
}
module.exports = { inspectorPort }

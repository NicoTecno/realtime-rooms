// Prueba del ciclo completo, TODO en un solo proceso (el test mismo levanta,
// mata y vuelve a levantar el server como proceso hijo).
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createReconnectingSocket } from '../src/reconnectingSocket.js'

const PORT = 8099
const URL_WS = `ws://localhost:${PORT}`
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../server')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let child = null
function startServer() {
  child = spawn('node', ['server.js'], { cwd: serverDir, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
  return child
}
async function killServer() {
  const c = child
  child = null
  c.kill('SIGKILL')
  await new Promise((r) => c.once('exit', r))
}
async function waitFor(cond, ms, label) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (cond()) return
    await sleep(25)
  }
  throw new Error(`timeout esperando: ${label}`)
}

let constructed = 0
class CountingWS extends globalThis.WebSocket {
  constructor(u) { super(u); constructed++ }
}

const log = []
let opens = 0
const messages = []
const sock = createReconnectingSocket(URL_WS, {
  WebSocketImpl: CountingWS,
  baseDelay: 50,
  maxDelay: 400,
  onStatus: (s, a) => log.push(s),
  onOpen: () => { opens++; sock.send({ type: 'join', room: 'test', name: `n${opens}` }) },
  onMessage: (d) => messages.push(JSON.parse(d)),
})

try {
  // 1) Server caído desde el inicio: debe reintentar con backoff, NO en loop apretado.
  await sleep(2000)
  console.log(`[1] server caído 2s -> intentos de conexión: ${constructed}`)
  assert.ok(constructed >= 4 && constructed <= 15, `intentos fuera de rango: ${constructed}`)
  assert.equal(sock.status, 'reconnecting')

  // 2) Levantar el server: conecta solo y el join funciona.
  startServer()
  await waitFor(() => opens === 1, 5000, 'primera conexión')
  await waitFor(() => messages.some((m) => m.type === 'joined'), 3000, 'joined #1')
  const id1 = messages.find((m) => m.type === 'joined').you.id
  console.log(`[2] conectó solo al levantar el server (id ${id1}) OK`)

  // 3) Matar el server: detecta el corte.
  await killServer()
  await waitFor(() => sock.status === 'reconnecting', 3000, 'detección del corte')
  assert.equal(sock.send({ type: 'chat', text: 'x' }), false)
  console.log('[3] corte detectado, status=reconnecting, send() devuelve false OK')

  // 4) Levantar de nuevo: reconecta solo, reenvía join, recibe joined nuevo.
  messages.length = 0
  startServer()
  await waitFor(() => opens === 2, 5000, 'reconexión')
  await waitFor(() => messages.some((m) => m.type === 'joined'), 3000, 'joined #2')
  console.log(`[4] reconectó solo y reenvió join (opens=${opens}) OK`)

  // 5) close() manual: no reintenta más.
  sock.close()
  const before = constructed
  await killServer()
  await sleep(600)
  assert.equal(constructed, before, 'no debería reintentar tras close()')
  assert.equal(sock.status, 'closed')
  console.log('[5] close() manual: sin más reintentos OK')

  console.log('\nTodo OK. Secuencia de estados:', log.join(' -> '))
} catch (e) {
  console.error('FALLÓ:', e.message)
  process.exitCode = 1
} finally {
  sock.close()
  if (child) child.kill('SIGKILL')
  setTimeout(() => process.exit(process.exitCode ?? 0), 100)
}

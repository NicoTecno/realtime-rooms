/**
 * WebSocket con reconexión automática (backoff exponencial + jitter).
 *
 * Puntos clave (y el bug del loop infinito que tenía la versión anterior):
 *  - Toda la lógica de "se cayó" vive en UNA función idempotente (`handleDown`),
 *    que se dispara desde `error` Y desde `close`. Hace falta los dos porque
 *    algunos runtimes (Node 22/undici) disparan `error` al fallar la conexión
 *    y nunca `close`, mientras que los navegadores disparan `error` y después
 *    `close`. Como es idempotente, da igual cuál llegue primero o si llegan ambos.
 *  - Al descartar un socket le sacamos los handlers ANTES de cerrarlo. Así el
 *    close() que hacemos nosotros no puede re-disparar error/close y volver a
 *    entrar acá (ese era el loop: cerrar dentro de onerror -> otro error -> ...).
 *  - Cada socket se compara con el actual (`ws !== socket`) para ignorar
 *    eventos de sockets viejos.
 *  - Un solo timer de reintento a la vez, así nunca se acumulan.
 *  - Al reconectar el server NO se acuerda de vos (id nuevo, sala vacía):
 *    por eso el cliente debe reenviar `join` dentro de onOpen.
 */
export function createReconnectingSocket(url, opts = {}) {
  const {
    onOpen,
    onMessage,
    onStatus,
    baseDelay = 500,
    maxDelay = 10000,
    factor = 2,
    jitter = 0.3, // 0.3 => el delay varía entre 70% y 100% del valor calculado
    WebSocketImpl = globalThis.WebSocket,
  } = opts

  let ws = null
  let timer = null
  let attempt = 0
  let manuallyClosed = false
  let status = null

  function setStatus(next) {
    if (next === status) return
    status = next
    onStatus?.(next, attempt)
  }

  function connect() {
    if (manuallyClosed) return
    const socket = new WebSocketImpl(url)
    ws = socket

    socket.onopen = () => {
      if (ws !== socket) return
      attempt = 0
      setStatus('open')
      onOpen?.()
    }

    socket.onmessage = (ev) => {
      if (ws !== socket) return
      onMessage?.(ev.data)
    }

    socket.onerror = () => handleDown(socket)
    socket.onclose = () => handleDown(socket)
  }

  // Idempotente: solo la primera llamada por socket hace algo.
  function handleDown(socket) {
    if (ws !== socket) return
    ws = null
    discard(socket)
    scheduleReconnect()
  }

  // Desarma un socket sin que pueda volver a llamarnos.
  function discard(socket) {
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
    try {
      socket.close()
    } catch {
      /* ya estaba cerrado o nunca llegó a abrir */
    }
  }

  function scheduleReconnect() {
    if (manuallyClosed || timer) return
    const ceiling = Math.min(maxDelay, baseDelay * factor ** attempt)
    const delay = ceiling * (1 - jitter + Math.random() * jitter)
    attempt += 1
    setStatus('reconnecting')
    timer = setTimeout(() => {
      timer = null
      connect()
    }, delay)
  }

  setStatus('connecting')
  connect()

  return {
    /** true si se mandó, false si no hay conexión abierta en este momento. */
    send(data) {
      const payload = typeof data === 'string' ? data : JSON.stringify(data)
      if (ws && ws.readyState === 1) {
        ws.send(payload)
        return true
      }
      return false
    },
    /** Cierre definitivo: no vuelve a reintentar. */
    close() {
      manuallyClosed = true
      clearTimeout(timer)
      timer = null
      if (ws) {
        const socket = ws
        ws = null
        discard(socket)
      }
      setStatus('closed')
    },
    get status() {
      return status
    },
  }
}

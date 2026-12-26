const { WebSocketServer, WebSocket } = require('ws')

const PORT = process.env.PORT || 8080

/**
 * Nada de Socket.io a propósito: esto es WebSocket nativo, tal cual lo
 * define el RFC 6455. Socket.io agrega salas, reconexión y fallback a
 * polling con una API cómoda, pero esconde justo lo que este proyecto
 * quiere mostrar — cómo se resuelven esas cosas cuando no hay nada
 * armando el trabajo sucio por vos.
 */
const wss = new WebSocketServer({ port: PORT })

// rooms: Map<roomName, Map<clientId, {ws, name, color, x, y}>>
const rooms = new Map()

let nextId = 1
const COLORS = ['#4aff9e', '#ffb627', '#ff5c5c', '#5ac8fa', '#c77dff', '#ffd166']

function getRoom(name) {
  if (!rooms.has(name)) rooms.set(name, new Map())
  return rooms.get(name)
}

function presenceList(room) {
  return [...room.entries()].map(([id, c]) => ({ id, name: c.name, color: c.color, x: c.x, y: c.y }))
}

function broadcast(room, message, excludeId = null) {
  const payload = JSON.stringify(message)
  for (const [id, client] of room) {
    if (id === excludeId) continue
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(payload)
  }
}

wss.on('connection', (ws) => {
  const clientId = String(nextId++)
  const colorIndex = (nextId - 2) % COLORS.length
  let room = null
  let roomName = null

  // --- Heartbeat de esta conexión puntual ---
  // pong() es un frame de control del protocolo mismo (no un mensaje
  // JSON de los nuestros) — el navegador lo contesta solo, ni el código
  // del cliente se entera. Sirve para distinguir "está en silencio" de
  // "se cortó sin avisar" (por ejemplo, alguien cerrando la notebook de
  // golpe, sin que el cierre prolijo del WebSocket llegue a mandarse).
  ws.isAlive = true
  ws.on('pong', () => {
    ws.isAlive = true
  })

  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }

    if (msg.type === 'join') {
      roomName = msg.room || 'default'
      room = getRoom(roomName)
      const me = {
        name: msg.name || `jugador-${clientId}`,
        color: COLORS[colorIndex],
        x: 40 + Math.random() * 220,
        y: 40 + Math.random() * 160,
      }
      room.set(clientId, { ws, ...me })

      ws.send(JSON.stringify({ type: 'joined', you: { id: clientId, ...me }, players: presenceList(room) }))
      broadcast(room, { type: 'presence', players: presenceList(room) })
      console.log(`[${roomName}] +${me.name} (${room.size} en la sala)`)
      return
    }

    if (msg.type === 'move' && room) {
      const client = room.get(clientId)
      if (!client) return
      client.x = msg.x
      client.y = msg.y
      broadcast(room, { type: 'moved', id: clientId, x: msg.x, y: msg.y }, clientId)
      return
    }

    if (msg.type === 'chat' && room) {
      const client = room.get(clientId)
      if (!client) return
      broadcast(room, { type: 'chat', id: clientId, name: client.name, text: String(msg.text).slice(0, 280) })
      return
    }
  })

  ws.on('close', () => {
    if (!room) return
    room.delete(clientId)
    broadcast(room, { type: 'presence', players: presenceList(room) })
    console.log(`[${roomName}] -cliente ${clientId} (${room.size} en la sala)`)
    if (room.size === 0) rooms.delete(roomName)
  })
})

// --- Heartbeat global: recorre todas las conexiones cada 15s ---
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate() // no contestó el ping anterior -- está muerta, cerrar de una
      continue
    }
    ws.isAlive = false
    ws.ping()
  }
}, 15000)

wss.on('close', () => clearInterval(heartbeat))

console.log(`Sala compartida escuchando en ws://localhost:${PORT}`)

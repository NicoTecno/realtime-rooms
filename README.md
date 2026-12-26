# Realtime Rooms — servidor WebSocket

Proyecto 6 de 8 del roadmap. Una sala compartida en tiempo real: varios
clientes conectados ven la posición de los demás actualizarse al
instante, más presencia (quién está conectado) y chat — el mismo
problema que un juego multiplayer como Argentum tiene que resolver todo
el tiempo, simplificado a su forma más chica.

**Stack:** Node.js · `ws` (nativo, sin Socket.io)

---

## 1. Por qué sin Socket.io

Socket.io resuelve salas, reconexión automática y hasta fallback a
polling si el navegador no puede abrir un WebSocket — todo con una API
muy cómoda. Justamente por eso no lo usé acá: esconde exactamente lo que
este proyecto quiere mostrar. `ws` es una implementación fiel del
protocolo (RFC 6455) y nada más — todo lo demás (salas, quién está
conectado, qué pasa si alguien se cae) lo armé a mano, así se ve
explícitamente cómo se resuelve.

## 2. Lo que WebSocket tiene de distinto a todo lo demás en el roadmap

REST, GraphQL, SOAP, JSON-RPC y gRPC (en sus modos unario y client
streaming) son, en el fondo, variaciones de "pedís, te contestan".
WebSocket es la excepción real: **una sola conexión TCP que queda
abierta**, y cualquiera de los dos lados manda un mensaje cuando quiere,
sin esperar que el otro pregunte primero. Arranca como un pedido HTTP
normal con un header `Upgrade: websocket` — el servidor contesta `101
Switching Protocols` y a partir de ahí ya no es HTTP, es la conexión
cruda quedando abierta.

## 3. Cómo se implementó

### `server.js`

Un solo archivo, sin Express — `new WebSocketServer({ port })` alcanza
por sí solo, no hace falta nada sirviendo HTTP alrededor si no hay
páginas que servir.

**Salas:** `rooms` es un `Map<nombreDeSala, Map<clientId, estado>>`. Un
cliente entra mandando `{"type": "join", "room": "..."}`; `getRoom`
crea la sala si no existía. Cuando la sala queda vacía
(`room.size === 0`), se borra del `Map` — no quedan salas fantasma
acumulándose para siempre.

**Broadcast:** `broadcast(room, mensaje, excludeId)` recorre todos los
clientes de la sala y les manda el mismo JSON — excepto, opcionalmente,
a quien lo originó. Se usa distinto según el caso:
- `move` excluye al emisor (no tiene sentido que te llegue tu propio movimiento de vuelta).
- `chat` NO excluye a nadie (tu propio mensaje también te aparece en el chat, como en cualquier chat de verdad).
- `presence` se manda completo cada vez que alguien entra o sale — la lista entera, no un diff, para simplificar la lógica (con pocos jugadores por sala el costo extra es insignificante).

**Heartbeat:** el bloque de `setInterval` al final es el patrón
recomendado por la documentación oficial de `ws` para un problema real:
si alguien cierra la notebook de golpe o se corta la red sin que el
frame de cierre llegue a mandarse, el servidor nunca se entera por las
vías normales (`close`) de que esa conexión ya no sirve. Cada 15
segundos, a cada cliente que no contestó el `ping` anterior se lo
termina (`ws.terminate()`); a los que sí contestaron, se les manda un
`ping` nuevo. `pong` es un frame de **control del protocolo**, no un
mensaje JSON de los nuestros — el navegador lo contesta solo, ningún
código de aplicación se entera de que pasó.

## 4. El protocolo de mensajes (todo JSON sobre el WebSocket)

| Dirección | Tipo | Campos | Qué hace |
|---|---|---|---|
| cliente → server | `join` | `room`, `name` | Entra a una sala |
| server → cliente | `joined` | `you`, `players` | Confirmación con tu id/color/posición y quién más está |
| server → sala | `presence` | `players` | Lista completa, cada vez que alguien entra o sale |
| cliente → server | `move` | `x`, `y` | Tu nueva posición |
| server → sala (menos vos) | `moved` | `id`, `x`, `y` | La posición de otro que se movió |
| cliente → server | `chat` | `text` | Un mensaje de chat |
| server → sala | `chat` | `id`, `name`, `text` | El mensaje, para todos (incluido quien lo mandó) |

## 5. Cómo correrlo y probarlo

```bash
cd server
npm install
node server.js
```

Levanta en `ws://localhost:8080`. Como ya tenés Postman, podés probarlo
ahí mismo — Postman soporta requests de WebSocket, no solo HTTP:

1. New → WebSocket Request → `ws://localhost:8080` → Connect.
2. En el panel de mensaje, mandá: `{"type":"join","room":"sala-1","name":"Nicolás"}`.
3. Vas a recibir el `joined` con tu id y posición.
4. Abrí una SEGUNDA conexión de WebSocket en otra pestaña de Postman, unite a la misma sala con otro nombre — la primera pestaña debería recibir un `presence` avisando que alguien más entró.
5. Desde la segunda, mandá `{"type":"move","x":100,"y":80}` — la primera recibe un `moved`.
6. Cerrá la segunda pestaña — la primera recibe un `presence` con un jugador menos.

## 6. Qué probé antes de mandártelo

Dos clientes de WebSocket reales (el nativo de Node) conectados a la
vez contra el servidor real, verificando en orden:

- Que el primero en entrar se ve a sí mismo solo en `players`.
- Que el segundo en entrar dispara un `presence` hacia el primero.
- Que un `move` le llega al otro cliente pero **no** de vuelta a quien lo mandó.
- Que un `chat` le llega a los dos, **incluido** quien lo mandó.
- Que al desconectarse uno, el otro recibe el `presence` actualizado.

Los 5 casos corrieron bien. Lo único que no probé de forma automatizada
es el heartbeat en sí (`ping`/`pong`) — un cliente de WebSocket normal
contesta el `ping` solo, a nivel de protocolo, así que simular una
conexión "zombie" de verdad requiere más que un test rápido; confío en
que el patrón es correcto porque es literalmente el que recomienda la
documentación oficial de `ws`, pero lo marco para que sepas que es la
única pieza sin verificación directa.

## 7. El Cliente y la interfaz gráfica

La carpeta `client/` contiene el frontend de este proyecto, que implementa la otra mitad crítica de cualquier proyecto real con WebSockets: **la reconexión y el manejo de estado en el cliente.**

El cliente está construido con **React sin build process**, utilizando `htm` y módulos ES nativos para una experiencia de desarrollo limpia y rápida. La estética de la UI tiene un diseño premium (dark mode/cyberpunk) con un mapa 2D interactivo renderizado en `<canvas>`.

**Características principales:**
- **Reconexión Automática Robusta:** Implementada en `src/reconnectingSocket.js`, maneja las caídas de conexión usando *exponential backoff* y *jitter* (para evitar que todos los clientes saturen el servidor reconectándose exactamente al mismo tiempo).
- **Manejo de Estado Realtime:** Sincronización del estado de conexión (conectando, conectado, reconectando, desconectado) y de la sala en tiempo real.
- **WebSocket Inspector:** Un panel de debug integrado en la UI (abajo a la derecha) que permite ver el tráfico crudo de WebSockets (entrante y saliente) en tiempo real. Excelente para propósitos educativos.
- **Renderizado Eficiente:** El uso de `requestAnimationFrame` para la interpolación de movimiento del usuario local y el repintado del `<canvas>` asegura que la app corra a 60 FPS fluidos.

## 8. Cómo correrlo y probar la experiencia completa

Para ver todo el sistema funcionando de punta a punta:

```bash
# terminal 1: Iniciar el servidor
cd server
npm install
node server.js

# terminal 2: Servir el frontend
cd client
python -m http.server 5173
```

1. Abrí `http://localhost:5173` en el navegador.
2. Entrá a una sala (por ejemplo `sala-1`).
3. Movete usando el mouse o las teclas WASD/Flechas.
4. Abrí una nueva pestaña en la misma URL, entrá a la misma sala y observá el Multijugador en tiempo real y el Chat.
5. **Prueba de fuego (Reconexión):** Detené el servidor de la terminal 1 (`Ctrl+C`). Observá cómo el cliente detecta la caída y comienza a intentar reconectar mostrando los intentos. Volvé a levantar el servidor y observá cómo el cliente se recupera automáticamente.

import { useState, useEffect, useRef, useCallback } from 'react';
import { createReconnectingSocket } from '../reconnectingSocket.js';

const SERVER = new URLSearchParams(location.search).get("server") || "ws://localhost:8080";
const W = 800, H = 520, STEP = 14;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const nowStr = () => new Date().toLocaleTimeString("es-AR", { hour12: false });

const STATUS_LABEL = {
  connecting:   "Conectando…",
  open:         "Conectado",
  reconnecting: "Reconectando…",
  closed:       "Desconectado",
};

function formatJSON(raw) {
  try {
    const obj = JSON.parse(raw);
    const type = obj.type ?? "";
    const rest = Object.entries(obj)
      .filter(([k]) => k !== "type")
      .map(([k, v]) => {
        const vs = typeof v === "string"
          ? `<span class="str">"${v}"</span>`
          : typeof v === "number"
          ? `<span class="num">${v}</span>`
          : typeof v === "object" && v !== null
          ? `<span class="num">{…}</span>`
          : String(v);
        return `<span class="key">${k}</span>: ${vs}`;
      }).join(", ");
    return `<span class="type">${type}</span>${rest ? ` { ${rest} }` : ""}`;
  } catch { return raw; }
}

export function Room({ name, room, onLeave }) {
  const [status,    setStatus]    = useState("connecting");
  const [attempt,   setAttempt]   = useState(0);
  const [players,   setPlayers]   = useState({});
  const [myId,      setMyId]      = useState(null);
  const [messages,  setMessages]  = useState([]);
  const [chatText,  setChatText]  = useState("");
  const [msgCount,  setMsgCount]  = useState(0);
  const [rxSec,     setRxSec]     = useState(0);
  const [debugOpen, setDebugOpen] = useState(true);
  const [debugLog,  setDebugLog]  = useState([]);

  const sockRef    = useRef(null);
  const myIdRef    = useRef(null);
  const playersRef = useRef({});
  const canvasRef  = useRef(null);
  const chatRef    = useRef(null);
  const countRef   = useRef(0);

  const commit = useCallback((next) => {
    playersRef.current = next;
    setPlayers({ ...next });
  }, []);

  const addMsg = useCallback((m) => {
    setMessages(prev => [...prev.slice(-149), m]);
  }, []);

  const addDebug = useCallback((dir, payload) => {
    const entry = {
      dir,
      time: nowStr(),
      html: formatJSON(typeof payload === "string" ? payload : JSON.stringify(payload))
    };
    setDebugLog(prev => [...prev.slice(-79), entry]);
  }, []);

  /* WebSocket */
  useEffect(() => {
    let wasOpen = false;
    const sock = createReconnectingSocket(SERVER, {
      onStatus: (s, a) => {
        setStatus(s); setAttempt(a);
        if (s === "reconnecting" && wasOpen)
          addMsg({ system: true, text: "Conexión perdida — reintentando…" });
      },
      onOpen: () => {
        if (wasOpen) addMsg({ system: true, text: "¡Reconectado!" });
        wasOpen = true;
        const joinMsg = { type: "join", room, name };
        sock.send(joinMsg);
        addDebug("out", joinMsg);
      },
      onMessage: (raw) => {
        countRef.current++;
        addDebug("in", raw);
        let msg; try { msg = JSON.parse(raw); } catch { return; }
        if (msg.type === "joined") {
          myIdRef.current = msg.you.id; setMyId(msg.you.id);
          commit(Object.fromEntries(msg.players.map(p => [p.id, p])));
        } else if (msg.type === "presence") {
          const next = Object.fromEntries(msg.players.map(p => [p.id, p]));
          const me = myIdRef.current;
          if (me && me in next && me in playersRef.current)
            next[me] = { ...next[me], x: playersRef.current[me].x, y: playersRef.current[me].y };
          commit(next);
        } else if (msg.type === "moved") {
          const p = playersRef.current[msg.id];
          if (p) commit({ ...playersRef.current, [msg.id]: { ...p, x: msg.x, y: msg.y } });
        } else if (msg.type === "chat") {
          addMsg({ id: msg.id, name: msg.name, text: msg.text,
                   color: playersRef.current[msg.id]?.color });
        }
      },
    });
    sockRef.current = sock;
    return () => sock.close();
  }, [name, room, addDebug, addMsg, commit]);

  /* Contador rx/s */
  useEffect(() => {
    const t = setInterval(() => {
      setRxSec(countRef.current);
      setMsgCount(prev => prev + countRef.current);
      countRef.current = 0;
    }, 1000);
    return () => clearInterval(t);
  }, []);

  /* Movimiento */
  const moveTo = useCallback((x, y) => {
    const id = myIdRef.current;
    const me = playersRef.current[id];
    if (id == null || !me) return;
    x = clamp(x, 0, W); y = clamp(y, 0, H);
    commit({ ...playersRef.current, [id]: { ...me, x, y } });
    const m = { type: "move", x: Math.round(x), y: Math.round(y) };
    sockRef.current?.send(m);
    addDebug("out", m);
  }, [commit, addDebug]);

  /* Teclado continuo con RAF */
  useEffect(() => {
    const KEY = { ArrowLeft:[-1,0], a:[-1,0], ArrowRight:[1,0], d:[1,0], ArrowUp:[0,-1], w:[0,-1], ArrowDown:[0,1], s:[0,1] };
    const pressed = new Set();
    let raf = null;
    const tick = () => {
      const me = playersRef.current[myIdRef.current];
      if (me) {
        let dx=0, dy=0;
        for (const k of pressed) { const d=KEY[k]; if(d){ dx+=d[0]; dy+=d[1]; } }
        if (dx||dy) moveTo(me.x+dx*STEP, me.y+dy*STEP);
      }
      raf = requestAnimationFrame(tick);
    };
    const dn = (e) => {
      if (e.target.tagName==="INPUT"||!KEY[e.key]) return;
      e.preventDefault();
      if (!pressed.size) raf=requestAnimationFrame(tick);
      pressed.add(e.key);
    };
    const up = (e) => {
      pressed.delete(e.key);
      if (!pressed.size && raf) { cancelAnimationFrame(raf); raf=null; }
    };
    window.addEventListener("keydown", dn);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", dn);
      window.removeEventListener("keyup", up);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [moveTo]);

  /* Canvas */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const g = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw; canvas.height = ch;
    }
    const sx = canvas.width / W;
    const sy = canvas.height / H;

    g.clearRect(0, 0, canvas.width, canvas.height);

    // Background gradient
    const bg = g.createRadialGradient(
      canvas.width*0.3, canvas.height*0.3, 0,
      canvas.width*0.5, canvas.height*0.5, canvas.width*0.8
    );
    bg.addColorStop(0, "#0f1d30");
    bg.addColorStop(1, "#080b12");
    g.fillStyle = bg;
    g.fillRect(0, 0, canvas.width, canvas.height);

    // Grid lines
    g.strokeStyle = "#1a2540"; g.lineWidth = 1;
    const GRID = 50;
    for (let i=0; i<=W; i+=GRID) { g.beginPath(); g.moveTo(i*sx,0); g.lineTo(i*sx,canvas.height); g.stroke(); }
    for (let j=0; j<=H; j+=GRID) { g.beginPath(); g.moveTo(0,j*sy); g.lineTo(canvas.width,j*sy); g.stroke(); }

    // Grid dots
    g.fillStyle = "#243050";
    for (let i=0; i<=W; i+=GRID) for (let j=0; j<=H; j+=GRID) {
      g.beginPath(); g.arc(i*sx, j*sy, 1.5, 0, Math.PI*2); g.fill();
    }

    // Players
    g.globalAlpha = status === "open" ? 1 : 0.3;
    for (const p of Object.values(players)) {
      const px = p.x * sx, py = p.y * sy;
      const R = 13 * Math.min(sx, sy);
      const isMe = p.id === myId;

      g.save();
      g.shadowColor = p.color; g.shadowBlur = isMe ? 28 : 16;

      // Halo
      g.beginPath(); g.arc(px, py, R + (isMe?6:4), 0, Math.PI*2);
      g.fillStyle = p.color + "22"; g.fill();

      // Body
      const gr = g.createRadialGradient(px-R*0.3, py-R*0.3, 0, px, py, R);
      gr.addColorStop(0, p.color+"ff"); gr.addColorStop(1, p.color+"99");
      g.beginPath(); g.arc(px, py, R, 0, Math.PI*2); g.fillStyle=gr; g.fill();

      // Me border
      if (isMe) {
        g.beginPath(); g.arc(px, py, R+2.5, 0, Math.PI*2);
        g.strokeStyle="#ffffff90"; g.lineWidth=2; g.stroke();
      }
      g.restore();

      // Name label
      g.save();
      const fs = Math.round(10.5 * Math.min(sx,sy));
      g.font = `600 ${fs}px Inter, sans-serif`;
      g.textAlign="center"; g.textBaseline="middle";
      const nm = isMe ? p.name+" ▶" : p.name;
      const tw = g.measureText(nm).width;
      const ny = py - R - 15*sy;
      const pad = 4;
      g.fillStyle="#00000099";
      g.beginPath();
      // roundRect polyfill
      const rx2 = px-tw/2-pad, ry2 = ny-fs/2-pad, rw=tw+pad*2, rh=fs+pad*2, r4=4;
      g.moveTo(rx2+r4, ry2);
      g.lineTo(rx2+rw-r4, ry2); g.arcTo(rx2+rw, ry2, rx2+rw, ry2+r4, r4);
      g.lineTo(rx2+rw, ry2+rh-r4); g.arcTo(rx2+rw, ry2+rh, rx2+rw-r4, ry2+rh, r4);
      g.lineTo(rx2+r4, ry2+rh); g.arcTo(rx2, ry2+rh, rx2, ry2+rh-r4, r4);
      g.lineTo(rx2, ry2+r4); g.arcTo(rx2, ry2, rx2+r4, ry2, r4);
      g.closePath(); g.fill();
      g.fillStyle = isMe ? "#ffffff" : p.color;
      g.fillText(nm, px, ny);
      g.restore();
    }
    g.globalAlpha = 1;
  }, [players, myId, status]);

  /* Auto-scroll chat */
  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const onCanvasClick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    moveTo(((e.clientX-r.left)/r.width)*W, ((e.clientY-r.top)/r.height)*H);
  };

  const sendChat = (e) => {
    e.preventDefault();
    const t = chatText.trim(); if (!t) return;
    const m = { type:"chat", text:t };
    if (!sockRef.current?.send(m)) addMsg({ system:true, text:"Sin conexión — mensaje no enviado" });
    else addDebug("out", m);
    setChatText("");
  };

  const playerList = Object.values(players);
  const showOverlay = status !== "open";
  const showReconnectBanner = status === "reconnecting";

  return (
    <>
    <div className="room-wrap">

      <div className="topbar">
        <div className="topbar-brand">
          <div className="topbar-brand-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
            </svg>
          </div>
          <span className="topbar-title">Realtime Rooms</span>
        </div>
        <div className="topbar-sep"></div>
        <span className="room-name">sala: <span>{room}</span></span>
        <div className="topbar-spacer"></div>
        <div className="metrics-row">
          <div className="metric-chip">rx <span>{rxSec}/s</span></div>
          <div className="metric-chip">total <span>{msgCount}</span></div>
        </div>
        <div className={"conn-badge " + status}>
          <div className="conn-dot"></div>
          {STATUS_LABEL[status]}{status==="reconnecting" && <small> (intento {attempt})</small>}
        </div>
        <button className="btn btn-ghost" style={{width:"auto",padding:"6px 12px",fontSize:"12px"}} onClick={onLeave} id="btn-leave">
          Salir
        </button>
      </div>

      <div className="room-body">

        <div className="panel panel-map">
          <div className="panel-map-header">
            <div className="panel-label">
              <div className="panel-label-dot"></div>
              Mapa compartido
            </div>
            <span style={{fontSize:"11px",color:"var(--text-muted)"}}>
              {playerList.length} jugador{playerList.length!==1?"es":""}
            </span>
          </div>
          <div className="canvas-wrap" onClick={onCanvasClick} id="canvas-wrap">
            <div className={"reconnect-banner" + (showReconnectBanner ? "" : " hidden")}>
              <div className="spinner-sm"></div>
              <span>Reconectando… intento {attempt}</span>
            </div>
            <canvas ref={canvasRef} id="canvas-map"></canvas>
            <div className={"canvas-overlay" + (showOverlay ? "" : " hidden")}>
              <div className="canvas-overlay-inner">
                <div className="spinner"></div>
                {status==="connecting"
                  ? <p>Conectando a <strong style={{color:"var(--accent)"}}>{SERVER}</strong></p>
                  : status==="reconnecting"
                  ? <><strong>Reconectando…</strong><p>Intento {attempt}</p></>
                  : <strong style={{color:"var(--red)"}}>Desconectado</strong>
                }
              </div>
            </div>
            <div className="canvas-hint">Clic para mover · Flechas / WASD</div>
          </div>
        </div>

        <div className="panel panel-players">
          <div className="panel-header">
            <div className="panel-label">
              <div className="panel-label-dot" style={{background:"var(--green)",boxShadow:"0 0 6px var(--green)"}}></div>
              Jugadores
            </div>
            <span className="player-count">{playerList.length}</span>
          </div>
          <div className="player-list">
            {playerList.length===0 && 
              <div style={{color:"var(--text-muted)",fontSize:"13px",textAlign:"center",marginTop:"24px",padding:"0 12px"}}>
                Nadie en la sala todavía
              </div>}
            {playerList.map(p => {
              const isMe = p.id===myId;
              return (
                <div key={p.id} className={"player-item"+(isMe?" me":"")}>
                  <div className="player-avatar"
                    style={{background:p.color, boxShadow:`0 0 10px ${p.color}60`}}>
                    {(p.name||"?").slice(0,2).toUpperCase()}
                  </div>
                  <div className="player-info">
                    <div className="player-name" style={{color:p.color}}>{p.name}</div>
                    <div className="player-pos">{Math.round(p.x??0)}, {Math.round(p.y??0)}</div>
                  </div>
                  {isMe && <span className="you-badge">vos</span>}
                </div>
              );
            })}
          </div>
        </div>

        <div className="panel panel-chat">
          <div className="panel-header">
            <div className="panel-label">
              <div className="panel-label-dot" style={{background:"var(--purple)",boxShadow:"0 0 6px var(--purple)"}}></div>
              Chat
            </div>
          </div>
          <div className="chat-messages" ref={chatRef} id="chat-messages">
            {messages.length===0 && 
              <div style={{color:"var(--text-muted)",fontSize:"12px",textAlign:"center",marginTop:"20px"}}>
                Nadie ha escrito nada todavía…
              </div>}
            {messages.map((m, i) => {
              if (m.system) return (
                <div key={i} className="chat-msg">
                  <div className="chat-msg-sys">{m.text}</div>
                </div>
              );
              const isMe = m.id===myId;
              return (
                <div key={i} className={"chat-msg"+(isMe?" self":"")}>
                  <div className="chat-msg-inner">
                    <div className="chat-msg-author">
                      <div className="chat-msg-author-dot" style={{background:m.color||"var(--text-dim)"}}></div>
                      <span style={{color:m.color||"var(--text-dim)"}}>{m.name}</span>
                    </div>
                    <div className="chat-msg-text">{m.text}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <form className="chat-form" onSubmit={sendChat} id="form-chat">
            <input id="input-chat" className="chat-input" placeholder="Escribí un mensaje…"
              maxLength="280" value={chatText}
              onInput={(e) => setChatText(e.target.value)} autoComplete="off" />
            <button type="submit" className="chat-send" id="btn-send-chat" title="Enviar">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="22" y1="2" x2="11" y2="13"/>
                <polygon points="22 2 15 22 11 13 2 9 22 2"/>
              </svg>
            </button>
          </form>
        </div>

      </div>
    </div>

    <div className={"panel-debug"+(debugOpen?"":" collapsed")} id="panel-debug">
      <div className="debug-header" onClick={()=>setDebugOpen(o=>!o)}>
        <span className="debug-title">📡 WebSocket Inspector</span>
        <span className="debug-badge">{debugLog.length}</span>
        <span className="debug-toggle">▼</span>
      </div>
      <div className="debug-log" id="debug-log">
        {[...debugLog].reverse().map((e,i) => (
          <div key={i} className="debug-entry">
            <span className={"debug-dir "+e.dir}>{e.dir==="in"?"▼ IN":"▲ OUT"}</span>
            <span className="debug-time">{e.time}</span>
            <span className="debug-payload" dangerouslySetInnerHTML={{__html:e.html}}></span>
          </div>
        ))}
      </div>
    </div>
  </> // actually I need a React fragment wrapping the whole thing because of the debug panel, wait! Let me wrap it with <>. 
  ); // I'll fix this below!
}

import { useState } from 'react';

const SERVER = new URLSearchParams(location.search).get("server") || "ws://localhost:8080";

export function Lobby({ onJoin }) {
  const [name, setName] = useState("");
  const [room, setRoom] = useState("sala-1");
  const handle = (e) => { e.preventDefault(); onJoin(name.trim() || "anónimo", room.trim() || "sala-1"); };

  return (
    <div className="lobby-wrap">
      <div className="lobby-card">
        <div className="lobby-header">
          <div className="lobby-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
            </svg>
          </div>
          <h1 className="lobby-title">Realtime Rooms</h1>
          <p className="lobby-subtitle">WebSocket nativo · RFC 6455 · Sin Socket.io</p>
          <div className="pill-row">
            <span className="pill pill-blue">full-duplex</span>
            <span className="pill pill-green">reconexión automática</span>
            <span className="pill pill-purple">ws://</span>
          </div>
        </div>
        <form onSubmit={handle}>
          <div className="form-group">
            <label className="form-label" htmlFor="input-name">Tu nombre</label>
            <input id="input-name" className="form-input" placeholder="jugador-1"
              value={name} onInput={(e) => setName(e.target.value)} autoComplete="off" autoFocus />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="input-room">Sala</label>
            <input id="input-room" className="form-input" placeholder="sala-1"
              value={room} onInput={(e) => setRoom(e.target.value)} autoComplete="off" />
          </div>
          <button type="submit" className="btn btn-primary" id="btn-join">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
              <polyline points="10 17 15 12 10 7"/>
              <line x1="15" y1="12" x2="3" y2="12"/>
            </svg>
            Entrar a la sala
          </button>
        </form>
        <div className="lobby-footer">{SERVER}</div>
      </div>
    </div>
  );
}

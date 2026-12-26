import { useState } from 'react';
import { Lobby } from './components/Lobby';
import { Room } from './components/Room';

function App() {
  const [session, setSession] = useState(null);

  return session ? (
    <Room name={session.name} room={session.room} onLeave={() => setSession(null)} />
  ) : (
    <Lobby onJoin={(name, room) => setSession({ name, room })} />
  );
}

export default App;

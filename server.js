const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const CARDS_PATH = path.join(__dirname, 'src', 'data', 'tfiCards.json');
const ALL_CARDS = JSON.parse(fs.readFileSync(CARDS_PATH, 'utf8'));

app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/cards', (_req, res) => res.json(ALL_CARDS));

const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'TF';
  for (let i = 0; i < 3; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeRoomCode() : code;
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function norm(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

function verifyConnection(cardA, cardB, claimedMovie) {
  const setA = new Set((cardA.films || []).map(norm));
  const shared = (cardB.films || []).filter(f => setA.has(norm(f)));
  const c = norm(claimedMovie);
  const matched = shared.find(f => norm(f) === c || (c.length >= 4 && (norm(f).includes(c) || c.includes(norm(f)))));
  return { valid: Boolean(matched), matchedFilm: matched || null, shared };
}

function broadcastRoom(room) {
  room.players.forEach(p => {
    io.to(p.id).emit('room:state', {
      code: room.code,
      hostId: room.hostId,
      status: room.status,
      settings: room.settings,
      currentRound: room.currentRound,
      turnIndex: room.turnIndex,
      centerCard: room.centerCard,
      drawPileCount: room.drawPile.length,
      pendingPlay: room.pendingPlay,
      players: room.players.map(pl => ({
        id: pl.id,
        name: pl.name,
        avatar: pl.avatar,
        handCount: pl.hand.length,
        seriesPenalty: pl.seriesPenalty
      })),
      myHand: p.hand
    });
  });
}

io.on('connection', socket => {
  socket.on('room:create', ({ name, avatar, settings }, cb) => {
    const code = makeRoomCode();
    const room = {
      code,
      hostId: socket.id,
      status: 'lobby',
      currentRound: 1,
      turnIndex: 0,
      centerCard: null,
      drawPile: [],
      discardPile: [],
      pendingPlay: null,
      settings: {
        handSize: settings?.handSize || 5,
        totalRounds: settings?.totalRounds || 1
      },
      players: [{ id: socket.id, name: name || 'Host', avatar: avatar || '🎬', hand: [], seriesPenalty: 0 }]
    };
    rooms.set(code, room);
    socket.join(code);
    cb?.({ ok: true, code });
    broadcastRoom(room);
  });

  socket.on('room:join', ({ code, name, avatar }, cb) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return cb?.({ ok: false, error: 'Room not found' });
    if (room.status !== 'lobby') return cb?.({ ok: false, error: 'Game already started' });
    if (room.players.length >= 8) return cb?.({ ok: false, error: 'Room full (max 8 players)' });
    room.players.push({ id: socket.id, name: name || 'Player', avatar: avatar || '🔥', hand: [], seriesPenalty: 0 });
    socket.join(room.code);
    cb?.({ ok: true, code: room.code });
    broadcastRoom(room);
  });

  socket.on('room:start', ({ code }) => {
    const room = rooms.get(code);
    if (!room || room.hostId !== socket.id || room.players.length < 2) return;
    const deck = shuffle(ALL_CARDS);
    let cursor = 0;
    room.players.forEach(p => {
      p.hand = deck.slice(cursor, cursor + room.settings.handSize);
      cursor += room.settings.handSize;
    });
    room.centerCard = deck[cursor++];
    room.discardPile = [];
    room.drawPile = deck.slice(cursor);
    room.status = 'playing';
    room.turnIndex = 0;
    room.pendingPlay = null;
    broadcastRoom(room);
  });

  socket.on('game:playCard', ({ code, cardId, movieName }) => {
    const room = rooms.get(code);
    if (!room || room.status !== 'playing' || room.pendingPlay) return;
    const player = room.players[room.turnIndex];
    if (!player || player.id !== socket.id) return;
    const card = player.hand.find(c => c.id === cardId);
    if (!card) return;
    const check = verifyConnection(room.centerCard, card, movieName);
    room.pendingPlay = { playerId: player.id, playerName: player.name, card, claimedMovie: movieName, ...check };
    broadcastRoom(room);
  });

  socket.on('game:resolvePlay', ({ code, action }) => {
    const room = rooms.get(code);
    if (!room || !room.pendingPlay) return;
    const pp = room.pendingPlay;
    const player = room.players.find(p => p.id === pp.playerId);
    room.pendingPlay = null;
    if (!player) return;

    if (action === 'challenge' && !pp.valid) {
      if (room.drawPile.length === 0 && room.discardPile.length) {
        room.drawPile = shuffle(room.discardPile);
        room.discardPile = [];
      }
      const penalty = room.drawPile.shift();
      if (penalty) player.hand.push(penalty);
    } else {
      const idx = player.hand.findIndex(c => c.id === pp.card.id);
      if (idx !== -1) {
        const [played] = player.hand.splice(idx, 1);
        room.discardPile.push(room.centerCard);
        room.centerCard = played;
        if (player.hand.length === 0) {
          room.players.forEach(pl => { pl.seriesPenalty += pl.hand.length; });
          room.status = 'finished';
          broadcastRoom(room);
          return;
        }
      }
    }
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    broadcastRoom(room);
  });

  socket.on('game:drawCard', ({ code }) => {
    const room = rooms.get(code);
    if (!room || room.status !== 'playing' || room.pendingPlay) return;
    const player = room.players[room.turnIndex];
    if (!player || player.id !== socket.id) return;
    if (room.drawPile.length === 0 && room.discardPile.length) {
      room.drawPile = shuffle(room.discardPile);
      room.discardPile = [];
    }
    const card = room.drawPile.shift();
    if (card) player.hand.push(card);
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    broadcastRoom(room);
  });

  socket.on('game:reaction', ({ code, emoji, label, sender }) => {
    io.to(code).emit('game:reaction', { emoji, label, sender });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`TFI Banisa server listening on http://localhost:${PORT}`));

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling']
});

const CARDS_PATH = path.join(__dirname, 'src', 'data', 'tfiCards.json');
const ALL_CARDS = JSON.parse(fs.readFileSync(CARDS_PATH, 'utf8'));

app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/cards', (_req, res) => res.json(ALL_CARDS));
app.get('/health', (_req, res) => res.status(200).json({ ok: true }));

const rooms = new Map();

function cleanCode(code) {
  return String(code || '').trim().toUpperCase();
}

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'TF';
  for (let i = 0; i < 3; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeRoomCode() : code;
}

function leaveCurrentRoom(socket) {
  const code = socket.data?.roomCode;
  if (!code) return;

  const room = rooms.get(code);
  socket.leave(code);
  socket.data.roomCode = null;

  if (!room) return;

  if (room.hostSocketId === socket.id) {
    socket.to(code).emit('room:msg', { type: 'host_left' });
    rooms.delete(code);
  } else {
    room.members.delete(socket.id);
    socket.to(code).emit('room:msg', {
      type: 'player_left',
      playerId: socket.data.playerId
    });
  }
}

io.on('connection', socket => {
  socket.on('room:create', ({ player } = {}, cb) => {
    leaveCurrentRoom(socket);
    const code = makeRoomCode();
    const room = {
      code,
      hostSocketId: socket.id,
      status: 'lobby',
      members: new Map([[socket.id, player]])
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.playerId = player?.id || socket.id;
    cb?.({ ok: true, code });
  });

  socket.on('room:join', ({ code, player } = {}, cb) => {
    const normalized = cleanCode(code);
    const room = rooms.get(normalized);
    if (!room) return cb?.({ ok: false, error: 'Room not found! Check the room code.' });
    if (room.status !== 'lobby') return cb?.({ ok: false, error: 'Game already started.' });
    if (room.members.size >= 8) return cb?.({ ok: false, error: 'Room is full (max 8 players).' });

    leaveCurrentRoom(socket);
    room.members.set(socket.id, player);
    socket.join(normalized);
    socket.data.roomCode = normalized;
    socket.data.playerId = player?.id || socket.id;

    cb?.({ ok: true, code: normalized });
    io.to(room.hostSocketId).emit('room:msg', {
      type: 'join_request',
      senderId: player?.id || socket.id,
      player
    });
  });

  socket.on('room:msg', msg => {
    const code = socket.data?.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;

    if (socket.id === room.hostSocketId) {
      if (msg?.type === 'sync_lobby') room.status = 'lobby';
      if (msg?.type === 'sync_game') room.status = msg.view === 'winner' ? 'finished' : 'playing';
    }

    socket.to(code).emit('room:msg', msg);
  });

  socket.on('room:leave', () => {
    leaveCurrentRoom(socket);
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`TFI Banisa server listening on port ${PORT}`);
});
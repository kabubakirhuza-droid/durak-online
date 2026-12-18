const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const { DurakEngine } = require('./game/DurakEngine');
const { chooseBotAction } = require('./game/BotAI');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

app.get('/api/info', (req, res) => {
  res.json({
    port: PORT,
    lanAddresses: getLanAddresses(),
  });
});

// Room store
const rooms = new Map();
const BOT_NAMES = ['Макс (Бот)', 'Алиса (Бот)', 'Дима (Бот)', 'Ева (Бот)', 'Рома (Бот)'];
const BOT_AVATARS = ['🤖', '🦊', '🐱', '🐼', '🦁'];

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function generateId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function getRoomLobbyState(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.engine ? room.engine.phase : 'lobby',
    options: room.options,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      isBot: p.isBot,
      connected: p.isBot ? true : !!(p.ws && p.ws.readyState === 1),
    })),
  };
}

function broadcastRoom(room) {
  const lobby = getRoomLobbyState(room);
  for (const p of room.players) {
    if (p.ws && p.ws.readyState === 1) {
      const payload = {
        type: 'state',
        lobby,
        game: room.engine ? room.engine.getStateForPlayer(p.id) : null,
      };
      p.ws.send(JSON.stringify(payload));
    }
  }
}

function broadcastReaction(room, playerId, emoji) {
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return;
  const msg = JSON.stringify({
    type: 'reaction',
    playerId,
    name: player.name,
    emoji,
  });
  for (const p of room.players) {
    if (p.ws && p.ws.readyState === 1) {
      p.ws.send(msg);
    }
  }
}

function scheduleBotTurn(room) {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
  if (!room.engine || room.engine.phase !== 'playing') return;

  // Find any bot that currently has a valid action
  const bots = room.players.filter((p) => p.isBot);
  if (bots.length === 0) return;

  room.botTimer = setTimeout(() => {
    if (!room.engine || room.engine.phase !== 'playing') return;
    let acted = false;
    for (const bot of bots) {
      const action = chooseBotAction(room.engine, bot.id);
      if (action) {
        let res = { ok: false };
        if (action.type === 'attack') res = room.engine.playAttack(bot.id, action.cardId);
        else if (action.type === 'defend') res = room.engine.playDefense(bot.id, action.cardId, action.targetIndex);
        else if (action.type === 'take') res = room.engine.takeCards(bot.id);
        else if (action.type === 'pass') res = room.engine.passTurn(bot.id);

        if (res.ok) {
          acted = true;
          broadcastRoom(room);
          break;
        }
      }
    }
    if (acted && room.engine && room.engine.phase === 'playing') {
      scheduleBotTurn(room);
    }
  }, 750);
}

function sendError(ws, message) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'error', message }));
  }
}

wss.on('connection', (ws) => {
  let currentRoom = null;
  let currentPlayerId = null;

  ws.on('message', (raw) => {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    if (data.type === 'create_room') {
      const code = generateRoomCode();
      const playerId = data.playerId || generateId();
      const player = {
        id: playerId,
        name: (data.name || 'Игрок').trim().slice(0, 18) || 'Игрок',
        avatar: data.avatar || '😎',
        isBot: false,
        ws,
      };
      const room = {
        code,
        hostId: playerId,
        players: [player],
        options: {
          mode: 'perevodnoy',
          deckSize: 36,
          throwInRule: 'all',
        },
        engine: null,
        botTimer: null,
      };
      rooms.set(code, room);
      currentRoom = room;
      currentPlayerId = playerId;

      ws.send(JSON.stringify({ type: 'joined', playerId, code }));
      broadcastRoom(room);
      return;
    }

    if (data.type === 'join_room') {
      const code = (data.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        return sendError(ws, `Комната ${code} не найдена`);
      }

      const incomingId = data.playerId;
      let player = incomingId ? room.players.find((p) => p.id === incomingId) : null;

      if (player) {
        // Reconnect
        player.ws = ws;
        if (data.name) player.name = data.name.trim().slice(0, 18) || player.name;
        if (data.avatar) player.avatar = data.avatar;
      } else {
        if (room.engine && room.engine.phase === 'playing') {
          return sendError(ws, 'Игра в этой комнате уже идёт');
        }
        if (room.players.length >= 6) {
          return sendError(ws, 'В комнате уже максимум игроков (6)');
        }
        const playerId = incomingId || generateId();
        player = {
          id: playerId,
          name: (data.name || 'Игрок').trim().slice(0, 18) || 'Игрок',
          avatar: data.avatar || '🃏',
          isBot: false,
          ws,
        };
        room.players.push(player);
      }

      currentRoom = room;
      currentPlayerId = player.id;
      ws.send(JSON.stringify({ type: 'joined', playerId: player.id, code }));
      broadcastRoom(room);
      return;
    }

    if (!currentRoom || !currentPlayerId) {
      return sendError(ws, 'Сначала войдите в комнату');
    }

    const room = currentRoom;

    if (data.type === 'update_options') {
      if (room.hostId !== currentPlayerId || room.engine) return;
      if (data.options) {
        if (['perevodnoy', 'podkidnoy'].includes(data.options.mode)) {
          room.options.mode = data.options.mode;
        }
        if ([36, 52].includes(Number(data.options.deckSize))) {
          room.options.deckSize = Number(data.options.deckSize);
        }
        if (['all', 'neighbors'].includes(data.options.throwInRule)) {
          room.options.throwInRule = data.options.throwInRule;
        }
      }
      broadcastRoom(room);
      return;
    }

    if (data.type === 'add_bot') {
      if (room.hostId !== currentPlayerId || room.engine) return;
      if (room.players.length >= 6) return sendError(ws, 'Максимум 6 игроков');
      const botIdx = room.players.filter((p) => p.isBot).length;
      room.players.push({
        id: 'bot_' + generateId(),
        name: BOT_NAMES[botIdx % BOT_NAMES.length],
        avatar: BOT_AVATARS[botIdx % BOT_AVATARS.length],
        isBot: true,
        ws: null,
      });
      broadcastRoom(room);
      return;
    }

    if (data.type === 'remove_player') {
      if (room.hostId !== currentPlayerId || room.engine) return;
      if (data.targetId === room.hostId) return;
      room.players = room.players.filter((p) => p.id !== data.targetId);
      broadcastRoom(room);
      return;
    }

    if (data.type === 'start_game') {
      if (room.hostId !== currentPlayerId) return;
      if (room.players.length < 2) {
        return sendError(ws, 'Нужно минимум 2 игрока (добавьте друга или бота)');
      }
      room.engine = new DurakEngine(room.players, room.options);
      broadcastRoom(room);
      scheduleBotTurn(room);
      return;
    }

    if (data.type === 'rematch') {
      if (room.hostId !== currentPlayerId) return;
      room.engine = new DurakEngine(room.players, room.options);
      broadcastRoom(room);
      scheduleBotTurn(room);
      return;
    }

    if (data.type === 'leave_room') {
      room.players = room.players.filter((p) => p.id !== currentPlayerId);
      if (room.players.filter((p) => !p.isBot).length === 0) {
        if (room.botTimer) clearTimeout(room.botTimer);
        rooms.delete(room.code);
      } else {
        if (room.hostId === currentPlayerId) {
          const nextHuman = room.players.find((p) => !p.isBot);
          if (nextHuman) room.hostId = nextHuman.id;
        }
        broadcastRoom(room);
      }
      currentRoom = null;
      currentPlayerId = null;
      return;
    }

    if (data.type === 'reaction') {
      if (typeof data.emoji === 'string' && data.emoji.length <= 8) {
        broadcastReaction(room, currentPlayerId, data.emoji);
      }
      return;
    }

    // Gameplay actions
    if (!room.engine) return;
    let res = { ok: false, error: 'Неизвестное действие' };

    if (data.type === 'attack') {
      res = room.engine.playAttack(currentPlayerId, data.cardId);
    } else if (data.type === 'defend') {
      res = room.engine.playDefense(currentPlayerId, data.cardId, data.targetIndex);
    } else if (data.type === 'take') {
      res = room.engine.takeCards(currentPlayerId);
    } else if (data.type === 'pass') {
      res = room.engine.passTurn(currentPlayerId);
    }

    if (!res.ok) {
      return sendError(ws, res.error);
    }

    broadcastRoom(room);
    scheduleBotTurn(room);
  });

  ws.on('close', () => {
    if (!currentRoom || !currentPlayerId) return;
    const room = currentRoom;
    const player = room.players.find((p) => p.id === currentPlayerId);
    if (player && player.ws === ws) {
      player.ws = null;
      // If in lobby and host leaves, pass host or keep slot for reconnect
      if (!room.engine) {
        broadcastRoom(room);
      } else {
        broadcastRoom(room);
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🃏 Дурак Онлайн запущен!`);
  console.log(`   Локально:   http://localhost:${PORT}`);
  for (const ip of getLanAddresses()) {
    console.log(`   В сети Wi-Fi: http://${ip}:${PORT}`);
  }
  console.log('');
});

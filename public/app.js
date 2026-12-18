const AVATARS = ['😎', '🦊', '🦁', '🐼', '😈', '👑', '🤠', '👾', '🐱', '🐸', '🔥', '🃏'];
const SUIT_SYMBOLS = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' };

const state = {
  ws: null,
  playerId: localStorage.getItem('durak_player_id') || '',
  name: localStorage.getItem('durak_name') || '',
  avatar: localStorage.getItem('durak_avatar') || '😎',
  roomCode: null,
  lobby: null,
  game: null,
  selectedCardId: null,
  soundEnabled: true,
  deferredPrompt: null,
  lanInfo: null,
  prevTableLen: 0,
};

// Audio synthesizer
const audioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)
  ? new (window.AudioContext || window.webkitAudioContext)()
  : null;

function playSound(type) {
  if (!state.soundEnabled || !audioCtx) return;
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);

  if (type === 'card') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.07);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.start(now);
    osc.stop(now + 0.08);
  } else if (type === 'win') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523, now);
    osc.frequency.setValueAtTime(659, now + 0.1);
    osc.frequency.setValueAtTime(784, now + 0.2);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.start(now);
    osc.stop(now + 0.35);
  } else if (type === 'error') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.start(now);
    osc.stop(now + 0.12);
  }
}

// DOM Helpers
const $ = (id) => document.getElementById(id);

function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  $(screenId).classList.add('active');
}

function showToast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

// WebSocket Connection
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}`);
  state.ws = ws;

  ws.onopen = () => {
    const params = new URLSearchParams(location.search);
    const urlRoom = params.get('room');
    if (state.roomCode) {
      ws.send(JSON.stringify({
        type: 'join_room',
        code: state.roomCode,
        playerId: state.playerId,
        name: state.name,
        avatar: state.avatar,
      }));
    } else if (urlRoom) {
      $('room-code-input').value = urlRoom.toUpperCase();
    }
  };

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'joined') {
      state.playerId = msg.playerId;
      state.roomCode = msg.code;
      localStorage.setItem('durak_player_id', msg.playerId);
      const url = new URL(location.href);
      url.searchParams.set('room', msg.code);
      history.replaceState(null, '', url.toString());
    } else if (msg.type === 'state') {
      state.lobby = msg.lobby;
      state.game = msg.game;
      render();
    } else if (msg.type === 'reaction') {
      showFloatingReaction(msg.name, msg.emoji);
    } else if (msg.type === 'error') {
      playSound('error');
      showToast(msg.message);
    }
  };

  ws.onclose = () => {
    setTimeout(connectWS, 1500);
  };
}

function send(payload) {
  if (state.ws && state.ws.readyState === 1) {
    state.ws.send(JSON.stringify(payload));
  } else {
    showToast('Переподключение к серверу...');
  }
}

// Card rendering & rules helpers on client
function createCardEl(card, trumpSuit) {
  const isRed = card.suit === 'hearts' || card.suit === 'diamonds';
  const sym = SUIT_SYMBOLS[card.suit];
  const el = document.createElement('div');
  el.className = `card ${isRed ? 'red' : ''} ${card.suit === trumpSuit ? 'is-trump' : ''}`;
  el.dataset.id = card.id;
  el.innerHTML = `
    <div class="card-corner">
      <span class="card-rank">${card.rank}</span>
      <span class="card-suit-sm">${sym}</span>
    </div>
    <div class="card-center">${sym}</div>
    <div class="card-corner bottom">
      <span class="card-rank">${card.rank}</span>
      <span class="card-suit-sm">${sym}</span>
    </div>
  `;
  return el;
}

function canBeatClient(attackCard, defenseCard, trumpSuit) {
  if (defenseCard.suit === attackCard.suit) {
    return defenseCard.value > attackCard.value;
  }
  return defenseCard.suit === trumpSuit && attackCard.suit !== trumpSuit;
}

function isCardPlayable(card, game) {
  if (!game || game.phase !== 'playing') return false;
  const me = game.players.find((p) => p.id === state.playerId);
  if (!me || me.outOrder !== null) return false;

  const isDefender = game.defenderId === state.playerId;

  if (isDefender) {
    if (game.taking) return false;
    // Can transfer?
    if (
      game.options.mode === 'perevodnoy' &&
      game.table.length > 0 &&
      game.table.every((p) => !p.defense && p.attack.rank === card.rank)
    ) {
      return true;
    }
    // Can beat any undefended?
    return game.table.some((p) => !p.defense && canBeatClient(p.attack, card, game.trumpSuit));
  }

  // Attacker / Thrower
  if (!game.canThrow) return false;
  if (game.table.length === 0) {
    return game.attackerId === state.playerId;
  }
  if (game.table.length >= game.maxTableCards) return false;

  const defender = game.players.find((p) => p.id === game.defenderId);
  const undefendedCount = game.table.filter((p) => !p.defense).length;
  if (defender && undefendedCount >= defender.cardCount) return false;

  const tableRanks = new Set();
  game.table.forEach((p) => {
    tableRanks.add(p.attack.rank);
    if (p.defense) tableRanks.add(p.defense.rank);
  });
  return tableRanks.has(card.rank);
}

// Render Loop
function render() {
  if (!state.lobby) {
    showScreen('screen-home');
    return;
  }

  if (!state.game) {
    showScreen('screen-lobby');
    renderLobby();
    $('modal-gameover').classList.add('hidden');
    return;
  }

  showScreen('screen-game');
  renderGame();
}

function renderLobby() {
  const lobby = state.lobby;
  const isHost = lobby.hostId === state.playerId;
  $('lobby-code').textContent = lobby.code;
  $('lobby-player-count').textContent = lobby.players.length;

  // LAN share hint
  if (state.lanInfo && state.lanInfo.lanAddresses.length > 0 && location.hostname === 'localhost') {
    const ip = state.lanInfo.lanAddresses[0];
    $('lan-hint').innerHTML = `Для друзей в одной сети Wi-Fi: <b>http://${ip}:${state.lanInfo.port}/?room=${lobby.code}</b>`;
    $('lan-hint').classList.remove('hidden');
  } else {
    $('lan-hint').classList.add('hidden');
  }

  const playersEl = $('lobby-players');
  playersEl.innerHTML = '';
  for (const p of lobby.players) {
    const row = document.createElement('div');
    row.className = 'lobby-player';
    const crown = p.id === lobby.hostId ? '👑 ' : '';
    const statusDot = p.connected ? '🟢' : '⚪';
    row.innerHTML = `
      <div class="lobby-player-info">
        <span class="lobby-player-avatar">${p.avatar}</span>
        <span>${crown}${p.name}</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="font-size:12px;">${statusDot}</span>
        ${isHost && p.id !== state.playerId ? `<button class="btn btn-xs btn-danger-outline" data-remove="${p.id}">✕</button>` : ''}
      </div>
    `;
    const rmBtn = row.querySelector('[data-remove]');
    if (rmBtn) {
      rmBtn.onclick = () => send({ type: 'remove_player', targetId: p.id });
    }
    playersEl.appendChild(row);
  }

  $('btn-add-bot').classList.toggle('hidden', !isHost || lobby.players.length >= 6);
  $('btn-start-game').classList.toggle('hidden', !isHost);
  $('waiting-host-msg').classList.toggle('hidden', isHost);

  document.querySelectorAll('#lobby-settings .segmented').forEach((seg) => {
    const key = seg.dataset.setting;
    const current = String(lobby.options[key]);
    seg.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === current);
      btn.disabled = !isHost;
    });
  });
}

function renderGame() {
  const g = state.game;
  if (g.table.length !== state.prevTableLen) {
    playSound('card');
    state.prevTableLen = g.table.length;
  }

  $('game-room-code').textContent = state.lobby.code;
  $('game-mode-badge').textContent = g.options.mode === 'perevodnoy' ? 'Переводной' : 'Подкидной';
  $('discard-count').textContent = g.discardCount;

  // Opponents (all except me)
  const oppRow = $('opponents-row');
  oppRow.innerHTML = '';
  const myIdx = g.players.findIndex((p) => p.id === state.playerId);
  const orderedOpps = [];
  for (let i = 1; i < g.players.length; i++) {
    orderedOpps.push(g.players[(myIdx + i) % g.players.length]);
  }

  for (const opp of orderedOpps) {
    const seat = document.createElement('div');
    seat.className = 'opponent-seat';
    if (opp.isAttacker) seat.classList.add('is-attacker');
    if (opp.isDefender) seat.classList.add('is-defender');
    if (opp.outOrder !== null) seat.classList.add('is-out');

    let roleText = '';
    let roleCls = '';
    if (opp.outOrder !== null) roleText = `Вышел #${opp.outOrder}`;
    else if (opp.isDefender) {
      roleText = g.taking ? 'Берёт карты' : 'Отбивается';
      roleCls = 'def';
    } else if (opp.isAttacker) roleText = 'Атакует';
    else if (opp.hasPassed) roleText = 'Пас';

    seat.innerHTML = `
      <div class="opp-avatar">${opp.avatar}</div>
      <div class="opp-meta">
        <div class="opp-name">${opp.name}</div>
        <div class="opp-sub">🃏 ${opp.cardCount}</div>
        ${roleText ? `<div class="opp-role ${roleCls}">${roleText}</div>` : ''}
      </div>
    `;
    oppRow.appendChild(seat);
  }

  // Deck & Trump
  const trumpSlot = $('trump-card-slot');
  const deckBack = $('deck-back');
  const emptyTrump = $('empty-trump-indicator');
  trumpSlot.innerHTML = '';

  if (g.deckCount > 0 && g.trumpCard) {
    trumpSlot.appendChild(createCardEl(g.trumpCard, g.trumpSuit));
    deckBack.classList.remove('hidden');
    $('deck-count').textContent = g.deckCount;
    emptyTrump.classList.add('hidden');
  } else {
    deckBack.classList.add('hidden');
    emptyTrump.classList.remove('hidden');
    emptyTrump.textContent = SUIT_SYMBOLS[g.trumpSuit];
    emptyTrump.style.color = (g.trumpSuit === 'hearts' || g.trumpSuit === 'diamonds') ? '#f87171' : '#f8fafc';
  }

  // Table Pairs
  const tableEl = $('table-cards');
  tableEl.innerHTML = '';
  const isDefender = g.defenderId === state.playerId;
  const selectedCard = g.myHand.find((c) => c.id === state.selectedCardId);

  g.table.forEach((pair, idx) => {
    const pairEl = document.createElement('div');
    pairEl.className = 'table-pair';

    const atkEl = createCardEl(pair.attack, g.trumpSuit);
    atkEl.classList.add('attack-card');
    pairEl.appendChild(atkEl);

    if (pair.defense) {
      const defEl = createCardEl(pair.defense, g.trumpSuit);
      defEl.classList.add('defense-card');
      pairEl.appendChild(defEl);
    } else if (isDefender && selectedCard && canBeatClient(pair.attack, selectedCard, g.trumpSuit)) {
      pairEl.classList.add('targetable');
      pairEl.onclick = () => {
        send({ type: 'defend', cardId: selectedCard.id, targetIndex: idx });
        state.selectedCardId = null;
      };
    }

    tableEl.appendChild(pairEl);
  });

  // Status Banner
  const banner = $('status-banner');
  if (g.lastEvent && g.lastEvent.message) {
    banner.textContent = g.lastEvent.message;
  }

  // Me badge & Action Buttons
  const me = g.players.find((p) => p.id === state.playerId);
  if (me) {
    let myRole = 'Наблюдатель';
    if (me.outOrder !== null) myRole = `Вышли #${me.outOrder}`;
    else if (me.isDefender) myRole = '🛡️ Вы защищаетесь';
    else if (me.isAttacker) myRole = '⚔️ Ваш ход';
    else if (g.canThrow) myRole = '➕ Можно подкинуть';
    else myRole = '⏳ Ждите хода';
    $('me-badge').textContent = myRole;
  }

  $('btn-take').classList.toggle('hidden', !g.canTake);
  const passBtn = $('btn-pass');
  passBtn.classList.toggle('hidden', !g.canPass);
  passBtn.textContent = g.taking ? 'Пас (не подкидываю)' : 'Бито';

  // My Hand
  const handEl = $('my-hand');
  handEl.innerHTML = '';
  g.myHand.forEach((card) => {
    const cardEl = createCardEl(card, g.trumpSuit);
    const playable = isCardPlayable(card, g);
    if (playable) cardEl.classList.add('playable');
    else cardEl.classList.add('disabled');

    if (state.selectedCardId === card.id) {
      cardEl.classList.add('selected');
    }

    cardEl.onclick = () => handleCardClick(card, playable, g);
    handEl.appendChild(cardEl);
  });

  // Game Over Modal
  if (g.phase === 'finished') {
    playSound('win');
    renderGameOver(g);
  } else {
    $('modal-gameover').classList.add('hidden');
  }
}

function handleCardClick(card, playable, g) {
  if (!playable) {
    showToast('Эту карту сейчас нельзя сыграть');
    return;
  }

  const isDefender = g.defenderId === state.playerId;

  if (!isDefender) {
    // Attacker / Thrower plays immediately
    state.selectedCardId = null;
    send({ type: 'attack', cardId: card.id });
    return;
  }

  // Defender: check if transfer
  const canTransfer =
    g.options.mode === 'perevodnoy' &&
    g.table.length > 0 &&
    g.table.every((p) => !p.defense && p.attack.rank === card.rank);

  const beatableSlots = g.table
    .map((p, idx) => (!p.defense && canBeatClient(p.attack, card, g.trumpSuit) ? idx : -1))
    .filter((idx) => idx !== -1);

  if (canTransfer && beatableSlots.length === 0) {
    send({ type: 'attack', cardId: card.id });
    state.selectedCardId = null;
    return;
  }

  if (beatableSlots.length === 1 && !canTransfer) {
    send({ type: 'defend', cardId: card.id, targetIndex: beatableSlots[0] });
    state.selectedCardId = null;
    return;
  }

  // Toggle selection so user can tap target card on table (or tap again to transfer if applicable)
  if (state.selectedCardId === card.id) {
    if (canTransfer) {
      send({ type: 'attack', cardId: card.id });
    }
    state.selectedCardId = null;
  } else {
    state.selectedCardId = card.id;
    showToast('Нажмите на карту на столе, которую хотите побить');
  }
  renderGame();
}

function renderGameOver(g) {
  const modal = $('modal-gameover');
  modal.classList.remove('hidden');
  const isHost = state.lobby.hostId === state.playerId;
  $('btn-rematch').classList.toggle('hidden', !isHost);

  const iAmLoser = g.loserId === state.playerId;
  $('gameover-emoji').textContent = iAmLoser ? '🤡' : '🏆';
  $('gameover-title').textContent = iAmLoser ? 'Вы остались Дураком!' : 'Победа!';
  $('gameover-subtitle').textContent = g.lastEvent ? g.lastEvent.message : '';

  const list = $('gameover-standings');
  list.innerHTML = '';
  for (const w of g.winners) {
    const row = document.createElement('div');
    row.className = 'standing-row';
    row.innerHTML = `<span>#${w.place} ${w.name}</span><span>🏅</span>`;
    list.appendChild(row);
  }
  if (g.loserId) {
    const loser = g.players.find((p) => p.id === g.loserId);
    if (loser) {
      const row = document.createElement('div');
      row.className = 'standing-row durak';
      row.innerHTML = `<span>${loser.avatar} ${loser.name}</span><span>Дурак 🃏</span>`;
      list.appendChild(row);
    }
  }
}

function showFloatingReaction(name, emoji) {
  const el = document.createElement('div');
  el.className = 'float-react';
  el.textContent = `${name}: ${emoji}`;
  $('floating-reactions').appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

// Init UI Events
function init() {
  $('player-name').value = state.name;

  const picker = $('avatar-picker');
  AVATARS.forEach((av) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `avatar-opt ${av === state.avatar ? 'selected' : ''}`;
    btn.textContent = av;
    btn.onclick = () => {
      state.avatar = av;
      localStorage.setItem('durak_avatar', av);
      picker.querySelectorAll('.avatar-opt').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
    };
    picker.appendChild(btn);
  });

  $('btn-create-room').onclick = () => {
    const name = $('player-name').value.trim() || 'Игрок';
    state.name = name;
    localStorage.setItem('durak_name', name);
    send({ type: 'create_room', name, avatar: state.avatar, playerId: state.playerId });
  };

  $('btn-join-room').onclick = () => {
    const code = $('room-code-input').value.trim().toUpperCase();
    if (code.length < 4) return showToast('Введите 4-значный код комнаты');
    const name = $('player-name').value.trim() || 'Игрок';
    state.name = name;
    localStorage.setItem('durak_name', name);
    send({ type: 'join_room', code, name, avatar: state.avatar, playerId: state.playerId });
  };

  $('btn-copy-link').onclick = async () => {
    let url = location.href;
    if (state.lanInfo && state.lanInfo.lanAddresses.length > 0 && location.hostname === 'localhost') {
      url = `http://${state.lanInfo.lanAddresses[0]}:${state.lanInfo.port}/?room=${state.lobby.code}`;
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Ссылка скопирована! Отправьте друзьям');
    } catch {
      showToast(`Код комнаты: ${state.lobby.code}`);
    }
  };

  $('btn-add-bot').onclick = () => send({ type: 'add_bot' });
  $('btn-start-game').onclick = () => send({ type: 'start_game' });
  $('btn-rematch').onclick = () => send({ type: 'rematch' });

  const leave = () => {
    send({ type: 'leave_room' });
    state.roomCode = null;
    state.lobby = null;
    state.game = null;
    history.replaceState(null, '', '/');
    render();
  };
  $('btn-leave-lobby').onclick = leave;
  $('btn-leave-game').onclick = leave;
  $('btn-back-home').onclick = leave;

  document.querySelectorAll('#lobby-settings .segmented button').forEach((btn) => {
    btn.onclick = () => {
      const key = btn.parentElement.dataset.setting;
      const val = btn.dataset.val;
      send({ type: 'update_options', options: { [key]: key === 'deckSize' ? Number(val) : val } });
    };
  });

  $('btn-take').onclick = () => send({ type: 'take' });
  $('btn-pass').onclick = () => send({ type: 'pass' });

  $('btn-sound').onclick = () => {
    state.soundEnabled = !state.soundEnabled;
    $('btn-sound').textContent = state.soundEnabled ? '🔊' : '🔇';
  };

  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.onclick = () => send({ type: 'reaction', emoji: btn.dataset.emoji });
  });

  // Fetch LAN info
  fetch('/api/info')
    .then((r) => r.json())
    .then((info) => {
      state.lanInfo = info;
      if (state.lobby) renderLobby();
    })
    .catch(() => {});

  // PWA Service Worker & Install Prompt
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    $('btn-install-pwa').classList.remove('hidden');
  });

  $('btn-install-pwa').onclick = async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    $('btn-install-pwa').classList.add('hidden');
  };

  connectWS();
}

init();

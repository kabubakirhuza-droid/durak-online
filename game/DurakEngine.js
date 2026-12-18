const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];
const RANKS_36 = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANKS_52 = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

const RANK_VALUES = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  'J': 11, 'Q': 12, 'K': 13, 'A': 14
};

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

class DurakEngine {
  constructor(players, options = {}) {
    this.options = {
      deckSize: options.deckSize === 52 ? 52 : 36,
      mode: options.mode === 'podkidnoy' ? 'podkidnoy' : 'perevodnoy', // 'podkidnoy' | 'perevodnoy'
      throwInRule: options.throwInRule === 'neighbors' ? 'neighbors' : 'all', // 'all' | 'neighbors'
    };

    this.players = players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar || '🃏',
      isBot: !!p.isBot,
      hand: [],
      outOrder: null, // 1st, 2nd, etc. when finished
      seatIndex: idx,
    }));

    this.deck = [];
    this.trumpCard = null;
    this.trumpSuit = null;
    this.discardCount = 0;

    // Bout state
    this.table = []; // Array of { attack: Card, defense: Card | null, attackerId: string }
    this.attackerIndex = 0;
    this.defenderIndex = 1;
    this.defenderInitialHandCount = 6;
    this.taking = false; // Defender pressed "Take", waiting for throw-ins or passes
    this.passedPlayers = new Set(); // Player IDs who clicked "Бито" / "Пас" for current table state
    this.winners = [];
    this.loserId = null; // The "Durak"
    this.phase = 'playing'; // 'playing' | 'finished'
    this.lastEvent = null;
    this.boutNumber = 1;

    this.initGame();
  }

  initGame() {
    const ranks = this.options.deckSize === 52 ? RANKS_52 : RANKS_36;
    const rawDeck = [];
    for (const suit of SUITS) {
      for (const rank of ranks) {
        rawDeck.push({
          id: `${rank}_${suit}`,
          suit,
          rank,
          value: RANK_VALUES[rank],
        });
      }
    }

    this.deck = shuffle(rawDeck);
    // Trump card is the bottom card of the deck (last to be drawn)
    this.trumpCard = this.deck[0];
    this.trumpSuit = this.trumpCard.suit;

    // Deal 6 cards to each player (pop from end of deck)
    for (let i = 0; i < 6; i++) {
      for (const p of this.players) {
        if (this.deck.length > 0) {
          p.hand.push(this.deck.pop());
        }
      }
    }

    for (const p of this.players) {
      this.sortHand(p.hand);
    }

    // Find player with lowest trump to start
    let minTrumpVal = Infinity;
    let firstAttacker = 0;
    this.players.forEach((p, idx) => {
      for (const c of p.hand) {
        if (c.suit === this.trumpSuit && c.value < minTrumpVal) {
          minTrumpVal = c.value;
          firstAttacker = idx;
        }
      }
    });

    this.attackerIndex = firstAttacker;
    this.defenderIndex = this.getNextActiveIndex(this.attackerIndex);
    this.defenderInitialHandCount = this.players[this.defenderIndex].hand.length;
    this.lastEvent = {
      type: 'game_started',
      message: `${this.players[this.attackerIndex].name} ходит первым`,
    };
  }

  sortHand(hand) {
    hand.sort((a, b) => {
      const aTrump = a.suit === this.trumpSuit ? 1 : 0;
      const bTrump = b.suit === this.trumpSuit ? 1 : 0;
      if (aTrump !== bTrump) return aTrump - bTrump;
      if (a.suit !== b.suit) return SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
      return a.value - b.value;
    });
  }

  isActivePlayer(player) {
    return player.outOrder === null;
  }

  getActivePlayers() {
    return this.players.filter((p) => this.isActivePlayer(p));
  }

  getNextActiveIndex(fromIndex) {
    const n = this.players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (fromIndex + step) % n;
      if (this.isActivePlayer(this.players[idx])) {
        return idx;
      }
    }
    return fromIndex;
  }

  getPrevActiveIndex(fromIndex) {
    const n = this.players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (fromIndex - step + n) % n;
      if (this.isActivePlayer(this.players[idx])) {
        return idx;
      }
    }
    return fromIndex;
  }

  canBeat(attackCard, defenseCard) {
    if (defenseCard.suit === attackCard.suit) {
      return defenseCard.value > attackCard.value;
    }
    if (defenseCard.suit === this.trumpSuit && attackCard.suit !== this.trumpSuit) {
      return true;
    }
    return false;
  }

  getTableRanks() {
    const ranks = new Set();
    for (const pair of this.table) {
      ranks.add(pair.attack.rank);
      if (pair.defense) ranks.add(pair.defense.rank);
    }
    return ranks;
  }

  getAllowedThrowers() {
    const defender = this.players[this.defenderIndex];
    const active = this.getActivePlayers().filter((p) => p.id !== defender.id);
    if (this.table.length === 0) {
      return [this.players[this.attackerIndex]];
    }
    if (this.options.throwInRule === 'neighbors') {
      const leftIdx = this.getPrevActiveIndex(this.defenderIndex);
      const rightIdx = this.getNextActiveIndex(this.defenderIndex);
      const allowedIds = new Set([
        this.players[this.attackerIndex].id,
        this.players[leftIdx].id,
        this.players[rightIdx].id,
      ]);
      return active.filter((p) => allowedIds.has(p.id));
    }
    return active;
  }

  maxTableCards() {
    const maxAllowed = this.boutNumber === 1 ? 5 : 6;
    return Math.min(maxAllowed, this.defenderInitialHandCount);
  }

  hasUndefended() {
    return this.table.some((pair) => !pair.defense);
  }

  allDefended() {
    return this.table.length > 0 && !this.hasUndefended();
  }

  canTransfer(playerId, card) {
    if (this.options.mode !== 'perevodnoy') return false;
    const defender = this.players[this.defenderIndex];
    if (playerId !== defender.id) return false;
    if (this.taking) return false;
    if (this.table.length === 0) return false;
    // Cannot transfer if any card has already been defended
    if (this.table.some((p) => p.defense !== null)) return false;
    // Must match rank on table
    if (!this.table.every((p) => p.attack.rank === card.rank)) return false;
    // Next active player must have enough cards to defend all + 1
    const nextDefIdx = this.getNextActiveIndex(this.defenderIndex);
    if (nextDefIdx === this.defenderIndex) return false;
    const nextDef = this.players[nextDefIdx];
    return nextDef.hand.length >= this.table.length + 1;
  }

  playAttack(playerId, cardId) {
    if (this.phase !== 'playing') return { ok: false, error: 'Игра уже завершена' };

    const player = this.players.find((p) => p.id === playerId);
    if (!player || !this.isActivePlayer(player)) {
      return { ok: false, error: 'Игрок не в игре' };
    }

    const cardIdx = player.hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) return { ok: false, error: 'Карта не найдена в руке' };
    const card = player.hand[cardIdx];

    // Check if defender is actually transferring
    if (player.id === this.players[this.defenderIndex].id) {
      if (this.canTransfer(playerId, card)) {
        return this.executeTransfer(player, cardIdx);
      }
      return { ok: false, error: 'Вы защищаетесь и не можете подкидывать' };
    }

    const allowedThrowers = this.getAllowedThrowers();
    if (!allowedThrowers.some((p) => p.id === playerId)) {
      return { ok: false, error: 'Сейчас не ваш черёд подкидывать' };
    }

    if (this.table.length === 0) {
      if (player.id !== this.players[this.attackerIndex].id) {
        return { ok: false, error: 'Первый ход делает атакующий' };
      }
    } else {
      if (this.table.length >= this.maxTableCards()) {
        return { ok: false, error: 'На столе уже максимум карт' };
      }
      const defender = this.players[this.defenderIndex];
      const undefendedCount = this.table.filter((p) => !p.defense).length;
      if (undefendedCount >= defender.hand.length) {
        return { ok: false, error: 'У защищающегося не хватит карт, чтобы отбиться' };
      }
      const tableRanks = this.getTableRanks();
      if (!tableRanks.has(card.rank)) {
        return { ok: false, error: 'Можно подкидывать только карты того же достоинства' };
      }
    }

    player.hand.splice(cardIdx, 1);
    this.table.push({
      attack: card,
      defense: null,
      attackerId: player.id,
    });
    this.passedPlayers.clear();

    this.lastEvent = {
      type: 'attack',
      playerId: player.id,
      card,
      message: `${player.name} пошёл картой ${this.formatCard(card)}`,
    };

    // If deck is empty and player has 0 cards, check win
    this.checkEmptyDeckWin(player);
    this.checkAutoResolveAfterTaking();

    return { ok: true };
  }

  executeTransfer(defender, cardIdx) {
    const card = defender.hand.splice(cardIdx, 1)[0];
    this.table.push({
      attack: card,
      defense: null,
      attackerId: defender.id,
    });

    const prevDefenderIdx = this.defenderIndex;
    this.attackerIndex = prevDefenderIdx;
    this.defenderIndex = this.getNextActiveIndex(prevDefenderIdx);
    this.defenderInitialHandCount = this.players[this.defenderIndex].hand.length;
    this.passedPlayers.clear();

    this.lastEvent = {
      type: 'transfer',
      playerId: defender.id,
      card,
      message: `${defender.name} перевёл на ${this.players[this.defenderIndex].name}!`,
    };

    this.checkEmptyDeckWin(defender);
    return { ok: true };
  }

  playDefense(playerId, cardId, targetIndex = null) {
    if (this.phase !== 'playing') return { ok: false, error: 'Игра уже завершена' };
    const defender = this.players[this.defenderIndex];
    if (playerId !== defender.id) {
      return { ok: false, error: 'Отбиваться может только защищающийся' };
    }
    if (this.taking) {
      return { ok: false, error: 'Вы уже решили забрать карты' };
    }

    const cardIdx = defender.hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) return { ok: false, error: 'Карта не найдена' };
    const card = defender.hand[cardIdx];

    // Find target undefended slot
    let slotIdx = targetIndex;
    if (slotIdx === null || slotIdx === undefined) {
      // Auto-pick first undefended slot that this card can beat
      slotIdx = this.table.findIndex((p) => !p.defense && this.canBeat(p.attack, card));
    }

    if (slotIdx < 0 || slotIdx >= this.table.length || this.table[slotIdx].defense) {
      return { ok: false, error: 'Неверная цель для защиты' };
    }

    if (!this.canBeat(this.table[slotIdx].attack, card)) {
      return { ok: false, error: 'Эта карта не бьёт атакующую' };
    }

    defender.hand.splice(cardIdx, 1);
    this.table[slotIdx].defense = card;
    this.passedPlayers.clear();

    this.lastEvent = {
      type: 'defend',
      playerId: defender.id,
      card,
      message: `${defender.name} отбился картой ${this.formatCard(card)}`,
    };

    this.checkEmptyDeckWin(defender);

    // If defender has 0 cards left and everything is defended, bout ends automatically!
    if (this.phase === 'playing' && defender.hand.length === 0 && this.allDefended()) {
      this.finishBoutBito();
    } else if (this.phase === 'playing' && this.allDefended() && this.table.length >= this.maxTableCards()) {
      this.finishBoutBito();
    }

    return { ok: true };
  }

  takeCards(playerId) {
    if (this.phase !== 'playing') return { ok: false, error: 'Игра завершена' };
    const defender = this.players[this.defenderIndex];
    if (playerId !== defender.id) {
      return { ok: false, error: 'Только защищающийся может взять карты' };
    }
    if (!this.hasUndefended()) {
      return { ok: false, error: 'Все карты уже отбиты' };
    }
    if (this.taking) {
      return { ok: false, error: 'Вы уже берёте карты' };
    }

    this.taking = true;
    this.passedPlayers.clear();
    this.lastEvent = {
      type: 'taking',
      playerId: defender.id,
      message: `${defender.name} берёт карты... Можно подкинуть или нажать «Пас»`,
    };

    this.checkAutoResolveAfterTaking();
    return { ok: true };
  }

  passTurn(playerId) {
    if (this.phase !== 'playing') return { ok: false, error: 'Игра завершена' };
    const defender = this.players[this.defenderIndex];
    if (playerId === defender.id) {
      return { ok: false, error: 'Защищающийся не может пасовать' };
    }
    if (this.table.length === 0) {
      return { ok: false, error: 'На столе ещё нет карт' };
    }
    if (!this.taking && this.hasUndefended()) {
      return { ok: false, error: 'Дождитесь, пока защищающийся отобьётся или возьмёт карты' };
    }

    const allowed = this.getAllowedThrowers();
    if (!allowed.some((p) => p.id === playerId)) {
      return { ok: false, error: 'Вы не участвуете в подкидывании' };
    }

    this.passedPlayers.add(playerId);

    // Check if all allowed throwers (who actually have cards!) have passed
    const activeThrowersWithCards = allowed.filter((p) => p.hand.length > 0);
    const allPassed = activeThrowersWithCards.every((p) => this.passedPlayers.has(p.id));

    if (allPassed) {
      if (this.taking) {
        this.finishBoutTake();
      } else if (this.allDefended()) {
        this.finishBoutBito();
      }
    } else {
      const player = this.players.find((p) => p.id === playerId);
      this.lastEvent = {
        type: 'pass',
        playerId,
        message: `${player.name}: «Пас»`,
      };
    }

    return { ok: true };
  }

  checkAutoResolveAfterTaking() {
    if (!this.taking || this.phase !== 'playing') return;
    const defender = this.players[this.defenderIndex];
    const allowed = this.getAllowedThrowers();
    const tableRanks = this.getTableRanks();

    const canAnyoneThrowMore =
      this.table.length < this.maxTableCards() &&
      this.table.filter((p) => !p.defense).length < defender.hand.length &&
      allowed.some(
        (p) =>
          !this.passedPlayers.has(p.id) &&
          p.hand.some((c) => tableRanks.has(c.rank))
      );

    if (!canAnyoneThrowMore) {
      this.finishBoutTake();
    }
  }

  refillHands() {
    // Draw order: attacker first, then other active players clockwise, defender last
    const n = this.players.length;
    const drawOrder = [];
    for (let step = 0; step < n; step++) {
      const idx = (this.attackerIndex + step) % n;
      if (idx !== this.defenderIndex && this.isActivePlayer(this.players[idx])) {
        drawOrder.push(this.players[idx]);
      }
    }
    if (this.isActivePlayer(this.players[this.defenderIndex])) {
      drawOrder.push(this.players[this.defenderIndex]);
    }

    for (const p of drawOrder) {
      while (p.hand.length < 6 && this.deck.length > 0) {
        p.hand.push(this.deck.pop());
      }
      this.sortHand(p.hand);
    }

    // Re-check if anyone finished with 0 cards and empty deck
    if (this.deck.length === 0) {
      for (const p of this.players) {
        if (this.isActivePlayer(p) && p.hand.length === 0) {
          this.markPlayerOut(p);
        }
      }
    }
  }

  finishBoutBito() {
    this.discardCount += this.table.length * 2;
    this.table = [];
    this.taking = false;
    this.passedPlayers.clear();

    this.refillHands();
    if (this.checkGameOver()) return;

    this.boutNumber++;
    // Defender becomes next attacker (if still active, else next active)
    if (this.isActivePlayer(this.players[this.defenderIndex])) {
      this.attackerIndex = this.defenderIndex;
    } else {
      this.attackerIndex = this.getNextActiveIndex(this.defenderIndex);
    }
    this.defenderIndex = this.getNextActiveIndex(this.attackerIndex);
    this.defenderInitialHandCount = this.players[this.defenderIndex].hand.length;

    this.lastEvent = {
      type: 'bito',
      message: `Бито! Следующий ход: ${this.players[this.attackerIndex].name}`,
    };
  }

  finishBoutTake() {
    const defender = this.players[this.defenderIndex];
    for (const pair of this.table) {
      defender.hand.push(pair.attack);
      if (pair.defense) defender.hand.push(pair.defense);
    }
    this.sortHand(defender.hand);

    this.table = [];
    this.taking = false;
    this.passedPlayers.clear();

    this.refillHands();
    if (this.checkGameOver()) return;

    this.boutNumber++;
    // Defender loses turn; next active player after defender attacks
    this.attackerIndex = this.getNextActiveIndex(this.defenderIndex);
    this.defenderIndex = this.getNextActiveIndex(this.attackerIndex);
    this.defenderInitialHandCount = this.players[this.defenderIndex].hand.length;

    this.lastEvent = {
      type: 'took',
      playerId: defender.id,
      message: `${defender.name} забрал карты. Ходит ${this.players[this.attackerIndex].name}`,
    };
  }

  checkEmptyDeckWin(player) {
    if (this.deck.length === 0 && player.hand.length === 0 && this.isActivePlayer(player)) {
      this.markPlayerOut(player);
      this.checkGameOver();
    }
  }

  markPlayerOut(player) {
    if (player.outOrder !== null) return;
    player.outOrder = this.winners.length + 1;
    this.winners.push({ id: player.id, name: player.name, place: player.outOrder });
  }

  checkGameOver() {
    const active = this.getActivePlayers();
    if (active.length <= 1) {
      this.phase = 'finished';
      if (active.length === 1) {
        this.loserId = active[0].id;
        this.lastEvent = {
          type: 'game_over',
          loserId: active[0].id,
          message: `Игра окончена! Дурак — ${active[0].name}!`,
        };
      } else {
        this.loserId = null;
        this.lastEvent = {
          type: 'game_over',
          loserId: null,
          message: 'Ничья! Все игроки вышли одновременно!',
        };
      }
      return true;
    }
    return false;
  }

  formatCard(card) {
    const suitSymbols = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' };
    return `${card.rank}${suitSymbols[card.suit]}`;
  }

  getStateForPlayer(playerId) {
    const defender = this.players[this.defenderIndex];
    const attacker = this.players[this.attackerIndex];
    const allowedThrowers = this.getAllowedThrowers();
    const canThrow = allowedThrowers.some((p) => p.id === playerId);
    const me = this.players.find((p) => p.id === playerId);

    let canPass = false;
    if (this.phase === 'playing' && me && this.isActivePlayer(me) && playerId !== defender.id && this.table.length > 0 && canThrow) {
      if ((this.taking || this.allDefended()) && !this.passedPlayers.has(playerId)) {
        canPass = true;
      }
    }

    let canTake = false;
    if (this.phase === 'playing' && playerId === defender.id && this.hasUndefended() && !this.taking) {
      canTake = true;
    }

    return {
      phase: this.phase,
      options: this.options,
      deckCount: this.deck.length,
      discardCount: this.discardCount,
      trumpCard: this.deck.length > 0 ? this.trumpCard : null,
      trumpSuit: this.trumpSuit,
      boutNumber: this.boutNumber,
      table: this.table,
      attackerId: attacker ? attacker.id : null,
      defenderId: defender ? defender.id : null,
      taking: this.taking,
      passedPlayerIds: Array.from(this.passedPlayers),
      winners: this.winners,
      loserId: this.loserId,
      lastEvent: this.lastEvent,
      canPass,
      canTake,
      canThrow,
      maxTableCards: this.maxTableCards(),
      myHand: me ? me.hand : [],
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isBot: p.isBot,
        cardCount: p.hand.length,
        outOrder: p.outOrder,
        seatIndex: p.seatIndex,
        isAttacker: attacker && p.id === attacker.id,
        isDefender: defender && p.id === defender.id,
        hasPassed: this.passedPlayers.has(p.id),
      })),
    };
  }
}

module.exports = { DurakEngine };

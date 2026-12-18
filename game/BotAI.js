function chooseBotAction(engine, botId) {
  if (engine.phase !== 'playing') return null;
  const bot = engine.players.find((p) => p.id === botId);
  if (!bot || bot.outOrder !== null) return null;

  const defender = engine.players[engine.defenderIndex];
  const attacker = engine.players[engine.attackerIndex];
  const state = engine.getStateForPlayer(botId);

  // Sort hand weakest first (non-trump low -> non-trump high -> trump low -> trump high)
  const sortedHand = [...bot.hand].sort((a, b) => {
    const aT = a.suit === engine.trumpSuit ? 1 : 0;
    const bT = b.suit === engine.trumpSuit ? 1 : 0;
    if (aT !== bT) return aT - bT;
    return a.value - b.value;
  });

  // 1. If bot is defender
  if (botId === defender.id) {
    if (engine.taking) return null;

    // Check if bot can transfer (Perevodnoy) with a non-trump or low card
    if (engine.options.mode === 'perevodnoy' && engine.table.length > 0 && !engine.table.some((p) => p.defense)) {
      const transferCard = sortedHand.find((c) => engine.canTransfer(botId, c) && c.suit !== engine.trumpSuit);
      if (transferCard) {
        return { type: 'attack', cardId: transferCard.id };
      }
    }

    // Find first undefended card
    const undefendedIdx = engine.table.findIndex((p) => !p.defense);
    if (undefendedIdx !== -1) {
      const attackCard = engine.table[undefendedIdx].attack;
      const validDefense = sortedHand.find((c) => engine.canBeat(attackCard, c));
      if (validDefense) {
        // Don't waste a high trump early if deck is big and many cards on table
        return { type: 'defend', cardId: validDefense.id, targetIndex: undefendedIdx };
      }
      // Cannot beat -> take cards
      return { type: 'take' };
    }
    return null;
  }

  // 2. If bot is attacker / thrower
  if (!state.canThrow) return null;

  // Initial attack
  if (engine.table.length === 0 && botId === attacker.id) {
    if (sortedHand.length > 0) {
      return { type: 'attack', cardId: sortedHand[0].id };
    }
    return null;
  }

  // Throw-in
  if (engine.table.length > 0 && engine.table.length < engine.maxTableCards()) {
    const undefendedCount = engine.table.filter((p) => !p.defense).length;
    if (undefendedCount < defender.hand.length) {
      const tableRanks = engine.getTableRanks();
      const throwCard = sortedHand.find((c) => {
        if (!tableRanks.has(c.rank)) return false;
        // Avoid throwing high trumps unless deck is empty
        if (c.suit === engine.trumpSuit && engine.deck.length > 0 && c.value >= 11) return false;
        return true;
      });
      if (throwCard && !engine.passedPlayers.has(botId)) {
        return { type: 'attack', cardId: throwCard.id };
      }
    }
  }

  // Otherwise pass if allowed
  if (state.canPass) {
    return { type: 'pass' };
  }

  return null;
}

module.exports = { chooseBotAction };

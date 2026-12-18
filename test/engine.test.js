const assert = require('assert');
const { DurakEngine } = require('../game/DurakEngine');

function testDealAndAttackDefend() {
  const players = [
    { id: 'p1', name: 'Алиса' },
    { id: 'p2', name: 'Боб' },
  ];
  const engine = new DurakEngine(players, { deckSize: 36, mode: 'perevodnoy' });

  assert.strictEqual(engine.deck.length, 24, '36 - 12 dealt = 24');
  assert.strictEqual(engine.players[0].hand.length, 6);
  assert.strictEqual(engine.players[1].hand.length, 6);

  const atkPlayer = engine.players[engine.attackerIndex];
  const defPlayer = engine.players[engine.defenderIndex];

  // Attack with first card
  const atkCard = atkPlayer.hand[0];
  const res1 = engine.playAttack(atkPlayer.id, atkCard.id);
  assert.strictEqual(res1.ok, true, 'Attacker should be able to play first card');
  assert.strictEqual(engine.table.length, 1);

  // Defender tries to take
  const resTake = engine.takeCards(defPlayer.id);
  assert.strictEqual(resTake.ok, true, 'Defender can take cards');
  // Since attacker has no matching card or if they do, check state
  if (engine.taking) {
    engine.passTurn(atkPlayer.id);
  }
  assert.strictEqual(engine.table.length, 0, 'Table should be cleared after take');
  assert.ok(defPlayer.hand.length >= 7, 'Defender should have picked up the card');
  console.log('✓ testDealAndAttackDefend passed');
}

function testCanBeat() {
  const engine = new DurakEngine([{ id: '1', name: 'A' }, { id: '2', name: 'B' }]);
  engine.trumpSuit = 'hearts';

  assert.strictEqual(
    engine.canBeat({ suit: 'spades', rank: '6', value: 6 }, { suit: 'spades', rank: '7', value: 7 }),
    true
  );
  assert.strictEqual(
    engine.canBeat({ suit: 'spades', rank: 'A', value: 14 }, { suit: 'hearts', rank: '6', value: 6 }),
    true
  );
  assert.strictEqual(
    engine.canBeat({ suit: 'hearts', rank: '7', value: 7 }, { suit: 'spades', rank: 'A', value: 14 }),
    false
  );
  console.log('✓ testCanBeat passed');
}

testDealAndAttackDefend();
testCanBeat();
console.log('All DurakEngine tests passed!');

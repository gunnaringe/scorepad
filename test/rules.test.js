import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reduce } from '../public/core.js';
import { shortNames, sequence, capCards, cardOptions, fitCardsToEntry, deckFit, scoreRound, computeRound, isAllAlone, minBid, summarize, cardsFor, bidBalance, tricksTotal, presetRules, matchPreset, presetFamily, playerProblem, sanitizeRules } from '../public/rules.js';

const players = (...names) => names.map((n) => ({ id: `ev-${n}`, type: 'addPlayer', pid: n, name: n.toUpperCase() }));
const game = (preset, pids, rules = {}, extra = {}) => ({ id: 'ev-g', type: 'newGame', gid: 'g', name: preset, rules: { ...presetRules(preset), ...rules }, players: pids, at: 1, ...extra });
let n = 0;
const round = (r) => ({ id: `ev-r${n++}`, type: 'putRound', gid: 'g', round: r, at: 2 });

test('selbuvist: exact hit is 10 + bid, miss is 0', () => {
  const s = reduce([...players('a', 'b', 'c'), game('selbuvist', ['a', 'b', 'c']),
    round({ id: 'r1', bids: { a: 1, b: 0, c: 0 }, tricks: { a: 1, b: 0, c: 0 } }),
    round({ id: 'r2', bids: { a: 2, b: 0, c: 1 }, tricks: { a: 1, b: 0, c: 1 } })]);
  const g = s.games.g;
  assert.deepEqual(scoreRound(g, g.rounds[1]), { a: 0, b: 10, c: 11 });
  assert.deepEqual(summarize(g).totals, { a: 11, b: 20, c: 21 });
});

test('selbuvist: penalty variant and card sequence', () => {
  const s = reduce([...players('a', 'b'), game('selbuvist', ['a', 'b'], { missPerTrick: 1 }),
    round({ id: 'r1', bids: { a: 3, b: 5 }, tricks: { a: 5, b: 5 } })]);
  const g = s.games.g;
  assert.deepEqual(scoreRound(g, g.rounds[0]), { a: -2, b: 15 });
  assert.equal(cardsFor(g, 0), 10);
  assert.equal(cardsFor(g, 10), 1);
  assert.equal(bidBalance(g, { a: 3, b: 5 }, 0), -2);
});

test('selbuvist: pending bids are not scored and mark the current round', () => {
  const s = reduce([...players('a', 'b'), game('selbuvist', ['a', 'b']),
    round({ id: 'r1', bids: { a: 1, b: 0 }, tricks: { a: 1, b: 0 } }),
    round({ id: 'r2', bids: { a: 1, b: 1 } })]);
  const sum = summarize(s.games.g);
  assert.equal(sum.pending.id, 'r2');
  assert.equal(sum.current, 1);
  assert.equal(sum.cards, 9);
  assert.deepEqual(sum.totals, { a: 11, b: 10 });
});

test('amerikaner: made contract, others score tricks', () => {
  const s = reduce([...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd']),
    round({ id: 'r1', contract: { kurtier: 'a', partner: 'c', bid: 8 }, tricks: { b: 3, d: 2 } })]);
  const g = s.games.g;
  assert.equal(tricksTotal(g, 0), 13);
  assert.deepEqual(scoreRound(g, g.rounds[0]), { a: 8, b: 3, c: 8, d: 2 });
});

test('amerikaner: failed contract is -bid, or 0 as house rule', () => {
  const evs = [...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd']),
    round({ id: 'r1', contract: { kurtier: 'a', partner: 'c', bid: 9 }, tricks: { b: 3, d: 2 } })];
  const g = reduce(evs).games.g;
  assert.deepEqual(scoreRound(g, g.rounds[0]), { a: -9, b: 3, c: -9, d: 2 });
  const g2 = reduce([...evs, { id: 'ev-u', type: 'updateGame', gid: 'g', rules: { fail: 'zero' } }]).games.g;
  assert.deepEqual(scoreRound(g2, g2.rounds[0]), { a: 0, b: 3, c: 0, d: 2 });
});

test('amerikaner: 🌟 scores its own points; minimum bid', () => {
  const s = reduce([...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd']),
    round({ id: 'r1', contract: { kurtier: 'a', partner: null, bid: 13 }, tricks: { b: 0, c: 0, d: 0 } })]);
  const g = s.games.g;
  assert.equal(summarize(g).totals.a, 52);
  // 52 is Amerikaner's target, so a made 🌟 wins the game.
  assert.equal(summarize(g).done, true);
  assert.deepEqual(summarize(g).winners, ['a']);
  assert.equal(minBid(g, 0), 1);
  const g2 = reduce([...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd'], { minBid: 7 })]).games.g;
  assert.equal(minBid(g2, 0), 7);
  const g3 = reduce([...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd'], { minBid: 40 })]).games.g;
  assert.equal(minBid(g3, 0), 13);
});

test('overridden scores replace the computed ones, and only for those players', () => {
  const s = reduce([...players('a', 'b'), game('selbuvist', ['a', 'b']),
    round({ id: 'r1', bids: { a: 1, b: 0 }, tricks: { a: 1, b: 0 }, override: { b: -5, ghost: 9 } })]);
  const g = s.games.g;
  assert.deepEqual(g.rounds[0].override, { b: -5 });
  assert.deepEqual(computeRound(g, g.rounds[0]), { a: 11, b: 10 });
  assert.deepEqual(summarize(g).totals, { a: 11, b: -5 });
});

test('editing and deleting an old round recalculates totals', () => {
  const base = [...players('a', 'b'), game('free', ['a', 'b']),
    round({ id: 'r1', scores: { a: 5, b: 1 } }),
    round({ id: 'r2', scores: { a: 2, b: 7 } })];
  assert.deepEqual(summarize(reduce(base).games.g).totals, { a: 7, b: 8 });
  const edited = reduce([...base, round({ id: 'r1', scores: { a: -5, b: 1 } })]).games.g;
  assert.deepEqual(summarize(edited).totals, { a: -3, b: 8 });
  assert.equal(edited.rounds.length, 2);
  const deleted = reduce([...base, { id: 'ev-d', type: 'deleteRound', gid: 'g', rid: 'r2' }]).games.g;
  assert.deepEqual(summarize(deleted).totals, { a: 5, b: 1 });
});

test('ranking ties and low-wins', () => {
  const s = reduce([...players('a', 'b', 'c'), game('free', ['a', 'b', 'c'], { lowWins: true, target: 10 }),
    round({ id: 'r1', scores: { a: 4, b: 4, c: 11 } })]);
  const sum = summarize(s.games.g);
  assert.deepEqual(sum.ranks, { a: 1, b: 1, c: 3 });
  assert.equal(sum.done, true);
  assert.deepEqual(sum.winners, ['a', 'b']);
});

test('reducer ignores junk without throwing', () => {
  const s = reduce([null, 42, { id: 'x', type: 'nope' }, { id: 'y', type: 'putRound', gid: 'missing' },
    ...players('a'), { id: 'z', type: 'newGame', gid: 'g', players: ['a', 'ghost', 'a'], rules: { lowWins: 'yes', evil: 1, entry: 'nope', cardsFrom: 999 } },
    { id: 'w', type: 'putRound', gid: 'g', round: { id: 'r', scores: { a: 'NaN', ghost: 4 } } }]);
  assert.deepEqual(s.games.g.players, ['a']);
  assert.deepEqual(s.games.g.rules, { cardsFrom: 52 });
  assert.deepEqual(s.games.g.rounds[0], { id: 'r', scores: {} });
});

test('presets are just rules; edits stop matching', () => {
  assert.equal(matchPreset(presetRules('selbuvist')), 'selbuvist');
  assert.equal(matchPreset({ ...presetRules('selbuvist'), cardsFrom: 7 }), null);
  assert.equal(matchPreset({}), 'free');
});

test('mixed rules: bids with fixed cards and trick points; ending by hand', () => {
  const s = reduce([...players('a', 'b', 'c'), game('free', ['a', 'b', 'c'], { entry: 'bids', cards: 'fixed', cardsFixed: 5, trickPoints: 1, hitBase: 5, hitPerTrick: 0 }),
    round({ id: 'r1', bids: { a: 2, b: 1, c: 1 }, tricks: { a: 2, b: 3, c: 0 } })]);
  const g = s.games.g;
  assert.equal(cardsFor(g, 3), 5);
  assert.deepEqual(scoreRound(g, g.rounds[0]), { a: 7, b: 3, c: 0 });
  assert.equal(summarize(g).done, false);
  const ended = reduce([...players('a', 'b', 'c'), game('free', ['a', 'b', 'c'], { entry: 'bids', cards: 'fixed', cardsFixed: 5, trickPoints: 1, hitBase: 5, hitPerTrick: 0 }),
    round({ id: 'r1', bids: { a: 2, b: 1, c: 1 }, tricks: { a: 2, b: 3, c: 0 } }), { id: 'ev-end', type: 'endGame', gid: 'g', ended: true }]).games.g;
  const sum = summarize(ended);
  assert.equal(sum.done, true);
  assert.deepEqual(sum.sorted, ['a', 'b', 'c']);
  assert.deepEqual(sum.winners, ['a']);
});

test('changing rules mid-game rescores old rounds', () => {
  const base = [...players('a', 'b'), game('selbuvist', ['a', 'b']), round({ id: 'r1', bids: { a: 1, b: 0 }, tricks: { a: 0, b: 1 } })];
  assert.deepEqual(summarize(reduce(base).games.g).totals, { a: 0, b: 0 });
  const g = reduce([...base, { id: 'ev-u2', type: 'updateGame', gid: 'g', rules: { missPerTrick: 2 }, name: 'Kveld' }]).games.g;
  assert.deepEqual(summarize(g).totals, { a: -2, b: -2 });
  assert.equal(g.name, 'Kveld');
});

test('player count checks follow the rules', () => {
  assert.equal(playerProblem(presetRules('selbuvist'), 6).key, 'rules.deck');
  assert.equal(playerProblem(presetRules('selbuvist'), 5), null);
  assert.equal(playerProblem(presetRules('amerikaner'), 2).key, 'rules.tooFew');
  assert.equal(playerProblem(presetRules('free'), 1), null);
  assert.deepEqual(sanitizeRules({ entry: 'bids', cards: 'x', target: -5 }), { entry: 'bids', target: 0 });
});

test('two devices starting the same round merge instead of stranding one', () => {
  const s = reduce([...players('a', 'b'), game('selbuvist', ['a', 'b']),
    round({ id: 'fromB', bids: { a: 1, b: 0 } }),
    round({ id: 'fromA', bids: { a: 0, b: 1 } })]);
  const g = s.games.g;
  assert.equal(g.rounds.length, 1);
  assert.deepEqual(g.rounds[0], { id: 'fromB', bids: { a: 0, b: 1 } });
  const sum = summarize(g);
  assert.equal(sum.pending.id, 'fromB');
  assert.equal(sum.cards, 10);
});

test('players can be added, removed and renamed mid-game', () => {
  const base = [...players('a', 'b', 'c'), game('selbuvist', ['a', 'b']),
    round({ id: 'r1', bids: { a: 1, b: 0 }, tricks: { a: 1, b: 0 } })];
  const g = reduce([...base, { id: 'ev-p', type: 'updateGame', gid: 'g', players: ['a', 'b', 'c'], firstDealer: 2 }]).games.g;
  assert.deepEqual(summarize(g).totals, { a: 11, b: 10, c: 0 });
  assert.equal(g.firstDealer, 2);
  const s2 = reduce([...base, { id: 'ev-r', type: 'renamePlayer', pid: 'a', name: 'Anne' }, { id: 'ev-q', type: 'updateGame', gid: 'g', players: ['a'] }]);
  assert.equal(s2.players.a.name, 'Anne');
  assert.deepEqual(summarize(s2.games.g).totals, { a: 11 });
});

test('🌟 is every trick alone and only where the rules allow it', () => {
  const mk = (rules) => reduce([...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd'], rules)]).games.g;
  const g = mk({});
  assert.equal(isAllAlone(g, { kurtier: 'a', partner: null, bid: 13 }, 0), true);
  assert.equal(isAllAlone(g, { kurtier: 'a', partner: 'b', bid: 13 }, 0), false);
  assert.equal(isAllAlone(g, { kurtier: 'a', partner: null, bid: 12 }, 0), false);
  assert.equal(isAllAlone(mk({ allAlone: false }), { kurtier: 'a', partner: null, bid: 13 }, 0), false);
});

test('🌟 points: made, failed, zero-miss, and 0 = like a normal bid', () => {
  const run = (rules, tricksOthers) => {
    const g = reduce([...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd'], rules),
      round({ id: 'r1', contract: { kurtier: 'a', partner: null, bid: 13 }, tricks: tricksOthers })]).games.g;
    return scoreRound(g, g.rounds[0]);
  };
  assert.equal(run({}, { b: 0, c: 0, d: 0 }).a, 52);
  assert.deepEqual(run({}, { b: 1, c: 0, d: 0 }), { a: -52, b: 1, c: 0, d: 0 });
  assert.equal(run({ fail: 'zero' }, { b: 1, c: 0, d: 0 }).a, 0);
  assert.equal(run({ allAlonePoints: 0 }, { b: 0, c: 0, d: 0 }).a, 13);
  assert.equal(run({ allAlonePoints: 100, doubleKurtier: true }, { b: 0, c: 0, d: 0 }).a, 100);
  // With a partner it is an ordinary 13 bid.
  const g = reduce([...players('a', 'b', 'c', 'd'), game('amerikaner', ['a', 'b', 'c', 'd']),
    round({ id: 'r1', contract: { kurtier: 'a', partner: 'b', bid: 13 }, tricks: { c: 0, d: 0 } })]).games.g;
  assert.deepEqual(scoreRound(g, g.rounds[0]), { a: 13, b: 13, c: 0, d: 0 });
});

const seq = (from, turn, to) => sequence({ cards: 'varies', cardsFrom: from, cardsTurn: turn, cardsTo: to });

test('card sequences: up and down, down and up, one way, uneven', () => {
  assert.deepEqual(seq(10, 1, 10), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(seq(1, 10, 1).length, 20);
  assert.deepEqual(seq(1, 10, 1).slice(8, 12), [9, 10, 10, 9]);
  assert.deepEqual(seq(5, 1, 1), [5, 4, 3, 2, 1]); // one way
  assert.deepEqual(seq(7, 3, 5), [7, 6, 5, 4, 3, 3, 4, 5]);
  assert.deepEqual(seq(3, 3, 3), [3]);
  assert.equal(sequence({ cards: 'fixed' }), null);
});

test('old saved rules (updown/downup/fixed + maxCards) still mean the same', () => {
  const read = (rules) => reduce([...players('a', 'b'), { id: 'g', type: 'newGame', gid: 'g', rules, players: ['a', 'b'], at: 1 }]).games.g.rules;
  const up = read({ cards: 'updown', maxCards: 7, entry: 'bids' });
  assert.deepEqual([up.cards, up.cardsFrom, up.cardsTurn, up.cardsTo, up.maxCards], ['varies', 1, 7, 1, undefined]);
  const down = read({ cards: 'downup', maxCards: 10, entry: 'bids' });
  assert.deepEqual([down.cardsFrom, down.cardsTurn, down.cardsTo], [10, 1, 10]);
  assert.equal(read({ cards: 'fixed', maxCards: 6, entry: 'bids' }).cardsFixed, 6);
  assert.equal(matchPreset({ ...read({ cards: 'downup', maxCards: 10, entry: 'bids' }) }), 'selbuvist');
});

test('not enough cards: the limit and the fix', () => {
  const rules = presetRules('selbuvist');
  const p = playerProblem(rules, 6);
  assert.equal(p.key, 'rules.deck');
  assert.equal(p.fit, 8);
  assert.equal(deckFit(6), 8);
  const fixed = capCards(rules, p.fit);
  assert.deepEqual([fixed.cardsFrom, fixed.cardsTurn, fixed.cardsTo], [8, 1, 8]);
  assert.equal(playerProblem(fixed, 6), null);
  assert.deepEqual(sequence(fixed).length, 16);
  const am = capCards({ ...presetRules('selbuvist'), cards: 'fixed', cardsFixed: 10 }, 8);
  assert.equal(am.cardsFixed, 8);
});

test('card options depend on the round type', () => {
  assert.deepEqual(cardOptions('scores'), []);
  assert.deepEqual(cardOptions('contract'), ['deck', 'fixed']);
  const fromBids = fitCardsToEntry({ ...presetRules('selbuvist'), entry: 'contract' });
  assert.equal(fromBids.cards, 'deck');
  assert.equal(fitCardsToEntry({ ...presetRules('selbuvist'), entry: 'scores' }).cards, 'none');
  assert.equal(fitCardsToEntry({ ...presetRules('free'), entry: 'contract' }).cards, 'deck');
  assert.equal(fitCardsToEntry({ ...presetRules('amerikaner'), entry: 'bids' }).cards, 'deck');
});

test('short names: initials, unique, only for long names', () => {
  assert.deepEqual(shortNames(['Kari Nordmann', 'Ola', 'Per', 'Lise']), ['KN', 'Ola', 'Per', 'Lise']);
  assert.deepEqual(shortNames(['Kari Nordmann', 'Kari Nilsen', 'Kari Norheim', 'Ola']), ['KN', 'KNi', 'KNo', 'Ola']);
  assert.deepEqual(shortNames(['Alexander', 'Alexandra', 'Bo', 'Cy', 'Di', 'Ed']), ['Al', 'Ale', 'Bo', 'Cy', 'Di', 'Ed']);
  // a short name that equals the initials of a long one is not reused
  assert.deepEqual(shortNames(['Kari Nordmann', 'KN', 'Ola', 'Per']), ['KNo', 'KN', 'Ola', 'Per']);
  // the limit shrinks with more players
  assert.equal(shortNames(['Ola Nordmann', 'A', 'B', 'C']).at(0), 'ON'); // 12 > 10
  assert.equal(shortNames(['Magnus', 'A', 'B', 'C', 'D', 'E', 'F', 'G']).at(0), 'Ma'); // 8 players: limit 5
  assert.equal(shortNames(['Magnus', 'A']).at(0), 'Magnus');
});

test('a preset capped to fit the deck is still that preset', () => {
  const capped = capCards(presetRules('selbuvist'), 8);
  assert.equal(matchPreset(capped), null);
  assert.equal(presetFamily(capped), 'selbuvist');
  assert.equal(presetFamily(presetRules('amerikaner')), 'amerikaner');
  // Any other change makes it own rules.
  assert.equal(presetFamily({ ...capped, hitBase: 5 }), null);
});

test('roundTotal: a non-negative number, 0 by default', () => {
  assert.equal(presetRules('free').roundTotal, 0);
  assert.equal(sanitizeRules({ roundTotal: 26 }).roundTotal, 26);
  assert.equal(sanitizeRules({ roundTotal: -5 }).roundTotal, 0);
  assert.equal(sanitizeRules({ roundTotal: 'x' }).roundTotal, undefined);
});

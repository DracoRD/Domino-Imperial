import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceToNextRound,
  chooseBestBotMove,
  computeBoardLayoutWithEnds,
  computeEloDelta,
  computeLevelProgress,
  createFullSet,
  createMatchState,
  drawFromBoneyardMove,
  getValidSides,
  passTurnMove,
  playTileMove,
} from './dominoEngine';

const basePlayers2 = [
  { uid: 'u1', displayName: 'Ana', avatarUrl: '', isBot: false, connected: true, elo: 1000, rankTier: 'Bronce', level: 1, activeSkin: 'ivory_classic' },
  { uid: 'b1', displayName: 'Mateo', avatarUrl: '', isBot: true, connected: true, elo: 1000, rankTier: 'Bronce', level: 1, activeSkin: 'ivory_classic' },
];

const basePlayers4 = [
  ...basePlayers2,
  { uid: 'b2', displayName: 'Sofia', avatarUrl: '', isBot: true, connected: true, elo: 1020, rankTier: 'Plata', level: 2, activeSkin: 'ivory_classic' },
  { uid: 'b3', displayName: 'Carlos', avatarUrl: '', isBot: true, connected: true, elo: 980, rankTier: 'Bronce', level: 1, activeSkin: 'ivory_classic' },
];

test('createFullSet produces 28 unique double-six domino tiles', () => {
  const set = createFullSet();
  assert.equal(set.length, 28);
  const ids = new Set(set.map((t) => t.id));
  assert.equal(ids.size, 28);
});

test('4-player deal gives 7 tiles each and 0 in boneyard', () => {
  const state = createMatchState({
    roomCode: 'TEST4',
    mode: 'casual',
    playerCount: 4,
    players: basePlayers4,
    rng: () => 0.42,
  });
  assert.equal(state.players.length, 4);
  for (const p of state.players) {
    assert.equal(p.hand.length, 7);
  }
  assert.equal(state.boneyard.length, 0);
  // Seat holding 6-6 starts
  const hasDoubleSix = state.players[state.currentTurnSeat].hand.some((t) => t.a === 6 && t.b === 6);
  assert.equal(hasDoubleSix, true);
});

test('2-player deal gives 7 tiles each and 14 in boneyard', () => {
  const state = createMatchState({
    roomCode: 'TEST2',
    mode: 'ranked',
    playerCount: 2,
    players: basePlayers2,
    rng: () => 0.25,
  });
  assert.equal(state.players[0].hand.length, 7);
  assert.equal(state.players[1].hand.length, 7);
  assert.equal(state.boneyard.length, 14);
});

test('playing tiles updates leftEnd, rightEnd, and rejects invalid plays', () => {
  let state = createMatchState({
    roomCode: 'PLAY1',
    mode: 'casual',
    playerCount: 2,
    players: basePlayers2,
  });
  // Override hands deterministically
  state = {
    ...state,
    currentTurnSeat: 0,
    players: [
      { ...state.players[0], hand: [{ id: '6-6', a: 6, b: 6 }, { id: '2-3', a: 2, b: 3 }] },
      { ...state.players[1], hand: [{ id: '4-6', a: 4, b: 6 }, { id: '0-1', a: 0, b: 1 }] },
    ],
    boneyard: [],
  };

  // Seat 0 plays 6-6
  let res = playTileMove(state, 0, '6-6', 'right');
  assert.equal(res.error, undefined);
  assert.equal(res.state.leftEnd, 6);
  assert.equal(res.state.rightEnd, 6);
  assert.equal(res.state.currentTurnSeat, 1);

  // Seat 1 tries invalid 0-1
  const bad = playTileMove(res.state, 1, '0-1', 'right');
  assert.ok(bad.error);

  // Seat 1 plays valid 4-6 on right
  res = playTileMove(res.state, 1, '4-6', 'right');
  assert.equal(res.error, undefined);
  assert.equal(res.state.leftEnd, 6);
  assert.equal(res.state.rightEnd, 4);
  assert.equal(res.state.board.length, 2);
});

test('boneyard draw is enforced before passing, and blocked game resolves lowest pip winner', () => {
  let state = createMatchState({
    roomCode: 'DRAW1',
    mode: 'casual',
    playerCount: 2,
    targetScore: 100,
    players: basePlayers2,
  });

  state = {
    ...state,
    currentTurnSeat: 0,
    board: [{ tile: { id: '6-6', a: 6, b: 6 }, leftPip: 6, rightPip: 6, isDouble: true, placedBySeat: 1, chainIndex: 0 }],
    leftEnd: 6,
    rightEnd: 6,
    players: [
      { ...state.players[0], hand: [{ id: '0-1', a: 0, b: 1 }] },
      { ...state.players[1], hand: [{ id: '2-3', a: 2, b: 3 }] },
    ],
    boneyard: [{ id: '0-2', a: 0, b: 2 }],
  };

  // Passing with non-empty boneyard fails
  const passFail = passTurnMove(state, 0);
  assert.ok(passFail.error);

  // Draw from boneyard succeeds
  const drew = drawFromBoneyardMove(state, 0);
  assert.equal(drew.error, undefined);
  assert.equal(drew.state.players[0].hand.length, 2);
  assert.equal(drew.state.boneyard.length, 0);

  // Now seat 0 passes
  const pass0 = passTurnMove(drew.state, 0);
  assert.equal(pass0.error, undefined);
  assert.equal(pass0.state.currentTurnSeat, 1);

  // Seat 1 passes -> Trancado! Seat 0 has 1+2=3 pips, Seat 1 has 2+3=5 pips -> Seat 0 wins 5 pts
  const pass1 = passTurnMove(pass0.state, 1);
  assert.equal(pass1.error, undefined);
  assert.equal(pass1.state.phase, 'round_end');
  assert.equal(pass1.state.lastRoundSummary?.reason, 'blocked');
  assert.equal(pass1.state.lastRoundSummary?.winnerSeat, 0);
  assert.equal(pass1.state.players[0].score, 5);
});

test('domino win triggers match_end when reaching targetScore and capicua adds 25 bonus', () => {
  let state = createMatchState({
    roomCode: 'WIN1',
    mode: 'ranked',
    playerCount: 2,
    targetScore: 30,
    players: basePlayers2,
  });

  state = {
    ...state,
    currentTurnSeat: 0,
    board: [
      { tile: { id: '3-5', a: 3, b: 5 }, leftPip: 3, rightPip: 5, isDouble: false, placedBySeat: 1, chainIndex: 0 },
    ],
    leftEnd: 3,
    rightEnd: 5,
    players: [
      { ...state.players[0], score: 0, hand: [{ id: '3-5', a: 3, b: 5 }] },
      { ...state.players[1], score: 0, hand: [{ id: '4-4', a: 4, b: 4 }] }, // 8 pips
    ],
    boneyard: [],
  };

  const res = playTileMove(state, 0, '3-5', 'right');
  assert.equal(res.error, undefined);
  assert.equal(res.state.lastRoundSummary?.capicua, true);
  assert.equal(res.state.players[0].score, 33); // 8 opponent pips + 25 capicua
  assert.equal(res.state.phase, 'match_end');
  assert.equal(res.state.winnerSeat, 0);
});

test('bot chooses valid move, ELO/level progress, and snaking layout keeps bounds', () => {
  const state = createMatchState({
    roomCode: 'BOT1',
    mode: 'casual',
    playerCount: 4,
    players: basePlayers4,
  });

  const move = chooseBestBotMove(state, state.currentTurnSeat);
  assert.equal(move.action, 'play');
  if (move.action === 'play') {
    const sides = getValidSides(
      state.players[state.currentTurnSeat].hand.find((t) => t.id === move.tileId)!,
      state.leftEnd,
      state.rightEnd,
      state.board.length,
    );
    assert.ok(sides.includes(move.side));
  }

  assert.ok(computeEloDelta(1000, 1000, true) > 0);
  assert.ok(computeEloDelta(1000, 1000, false) < 0);
  assert.equal(computeLevelProgress(0).level, 1);
  assert.equal(computeLevelProgress(400).level, 3);

  const nextRound = advanceToNextRound({
    ...state,
    lastRoundSummary: {
      roundNumber: 1,
      winnerSeat: 2,
      winnerName: 'Sofia',
      reason: 'domino',
      pointsAwarded: 12,
      capicua: false,
      remainingPipsBySeat: {},
    },
  });
  assert.equal(nextRound.roundNumber, 2);
  assert.equal(nextRound.currentTurnSeat, 2);

  // Test 28-tile board layout (including doubles) has ZERO gaps between adjacent tiles and ZERO overlaps
  const full28Board = Array.from({ length: 28 }, (_, i) => {
    const isDbl = i === 14 || i === 18 || i === 9 || i === 4;
    const a = i % 7;
    const b = isDbl ? a : (i + 1) % 7;
    return {
      tile: { id: `t-${i}`, a, b },
      leftPip: a,
      rightPip: b,
      isDouble: isDbl,
      placedBySeat: i % 4,
      chainIndex: i - 14,
    };
  });
  const layoutRes = computeBoardLayoutWithEnds(full28Board);
  const layout = layoutRes.tiles;
  assert.equal(layout.length, 28);

  const bounds = layout.map((p) => ({
    minX: p.x - p.width / 2,
    maxX: p.x + p.width / 2,
    minY: p.y - p.height / 2,
    maxY: p.y + p.height / 2,
  }));

  // Assert ZERO overlap between every pair of tiles
  for (let i = 0; i < bounds.length; i++) {
    for (let j = i + 1; j < bounds.length; j++) {
      const ox = Math.min(bounds[i].maxX, bounds[j].maxX) - Math.max(bounds[i].minX, bounds[j].minX);
      const oy = Math.min(bounds[i].maxY, bounds[j].maxY) - Math.max(bounds[i].minY, bounds[j].minY);
      const area = ox > 1e-6 && oy > 1e-6 ? ox * oy : 0;
      assert.equal(area, 0, `Tile ${i} and ${j} overlap with area ${area}`);
    }
  }

  // Assert ZERO gap (exact shared edge >= 1.0 unit) between every consecutive pair
  for (let i = 0; i < bounds.length - 1; i++) {
    const a = bounds[i];
    const b = bounds[i + 1];
    const touchVerticalEdge =
      (Math.abs(a.maxX - b.minX) < 1e-6 || Math.abs(b.maxX - a.minX) < 1e-6) &&
      Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) >= 1.0 - 1e-6;
    const touchHorizontalEdge =
      (Math.abs(a.maxY - b.minY) < 1e-6 || Math.abs(b.maxY - a.minY) < 1e-6) &&
      Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) >= 1.0 - 1e-6;
    assert.ok(
      touchVerticalEdge || touchHorizontalEdge,
      `Gap detected between tile ${i} and ${i + 1}`,
    );
  }

  // Assert previewForTile sits flush against the last right/left tile with zero gap
  assert.ok(layoutRes.rightEnd);
  const preview = layoutRes.rightEnd!.previewForTile({ id: '6-2', a: 6, b: 2 });
  const lastB = bounds[bounds.length - 1];
  const pB = {
    minX: preview.x - preview.width / 2,
    maxX: preview.x + preview.width / 2,
    minY: preview.y - preview.height / 2,
    maxY: preview.y + preview.height / 2,
  };
  const touchesRight =
    ((Math.abs(lastB.maxX - pB.minX) < 1e-6 || Math.abs(pB.maxX - lastB.minX) < 1e-6) &&
      Math.min(lastB.maxY, pB.maxY) - Math.max(lastB.minY, pB.minY) >= 1.0 - 1e-6) ||
    ((Math.abs(lastB.maxY - pB.minY) < 1e-6 || Math.abs(pB.maxY - lastB.minY) < 1e-6) &&
      Math.min(lastB.maxX, pB.maxX) - Math.max(lastB.minX, pB.minX) >= 1.0 - 1e-6);
  assert.ok(touchesRight, 'Preview tile must touch last board tile with zero gap');
});

test('3-player deal gives 7 tiles each and 7 in boneyard', () => {
  const state = createMatchState({
    roomCode: 'TRIO1',
    mode: 'casual',
    playerCount: 3,
    players: basePlayers4.slice(0, 3),
  });
  assert.equal(state.players.length, 3);
  for (const p of state.players) {
    assert.equal(p.hand.length, 7);
  }
  assert.equal(state.boneyard.length, 7);
});

test('2v2 teamMode awards opposing team pips to both partners and resolves team trancado', () => {
  let state = createMatchState({
    roomCode: 'PAIR1',
    mode: 'casual',
    playerCount: 4,
    teamMode: true,
    targetScore: 20,
    players: basePlayers4,
  });

  state = {
    ...state,
    currentTurnSeat: 0,
    board: [
      { tile: { id: '2-4', a: 2, b: 4 }, leftPip: 2, rightPip: 4, isDouble: false, placedBySeat: 1, chainIndex: 0 },
    ],
    leftEnd: 2,
    rightEnd: 4,
    players: [
      { ...state.players[0], hand: [{ id: '4-6', a: 4, b: 6 }] }, // Seat 0 (Team 0)
      { ...state.players[1], hand: [{ id: '6-6', a: 6, b: 6 }] }, // Seat 1 (Team 1, 12 pips)
      { ...state.players[2], hand: [{ id: '5-5', a: 5, b: 5 }] }, // Seat 2 (Team 0 partner, 10 pips)
      { ...state.players[3], hand: [{ id: '4-5', a: 4, b: 5 }] }, // Seat 3 (Team 1, 9 pips)
    ],
    boneyard: [],
  };

  const res = playTileMove(state, 0, '4-6', 'right');
  assert.equal(res.error, undefined);
  // Opposing team pips = 12 + 9 = 21 >= targetScore 20 -> Team 0 wins!
  assert.deepEqual(res.state.teamScores, [21, 0]);
  assert.equal(res.state.players[0].score, 21);
  assert.equal(res.state.players[2].score, 21);
  assert.equal(res.state.players[1].score, 0);
  assert.equal(res.state.winnerTeam, 0);
  assert.equal(res.state.phase, 'match_end');
});


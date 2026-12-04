export interface DominoTile {
  id: string;
  a: number;
  b: number;
}

export type BoardSide = 'left' | 'right';

export interface PlacedTile {
  tile: DominoTile;
  leftPip: number;
  rightPip: number;
  isDouble: boolean;
  placedBySeat: number;
  /** Position along the chain relative to anchor (0 = anchor/spinner) */
  chainIndex: number;
}

export interface PlayerState {
  seat: number;
  uid: string;
  displayName: string;
  avatarUrl: string;
  isBot: boolean;
  connected: boolean;
  hand: DominoTile[];
  score: number;
  elo: number;
  rankTier: string;
  level: number;
  activeSkin: string;
}

export type GameMode = 'casual' | 'ranked' | 'tournament' | 'private';

export interface RoundSummary {
  roundNumber: number;
  winnerSeat: number | null; // null if tied blocked game
  winnerName: string;
  reason: 'domino' | 'blocked' | 'tie_blocked';
  pointsAwarded: number;
  capicua: boolean;
  remainingPipsBySeat: Record<number, number>;
}

export interface DominoMatchState {
  roomCode: string;
  mode: GameMode;
  playerCount: 2 | 3 | 4;
  teamMode: boolean;
  teamScores: [number, number];
  winnerTeam: 0 | 1 | null;
  targetScore: number;
  anteCoins: number;
  potCoins: number;
  roundNumber: number;
  phase: 'waiting' | 'playing' | 'round_end' | 'match_end';
  players: PlayerState[];
  boneyard: DominoTile[];
  board: PlacedTile[];
  leftEnd: number | null;
  rightEnd: number | null;
  currentTurnSeat: number;
  consecutivePasses: number;
  lastActionText: string;
  lastRoundSummary: RoundSummary | null;
  winnerSeat: number | null;
  turnDeadlineMs: number;
}

export function createFullSet(): DominoTile[] {
  const tiles: DominoTile[] = [];
  for (let a = 0; a <= 6; a++) {
    for (let b = a; b <= 6; b++) {
      tiles.push({ id: `${a}-${b}`, a, b });
    }
  }
  return tiles;
}

export function shuffleTiles(tiles: DominoTile[], rng: () => number = Math.random): DominoTile[] {
  const copy = [...tiles];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function tilePipSum(tile: DominoTile): number {
  return tile.a + tile.b;
}

export function handPipSum(hand: DominoTile[]): number {
  return hand.reduce((acc, t) => acc + t.a + t.b, 0);
}

export function findOpeningSeatAndTile(players: PlayerState[]): { seat: number; tileId: string } {
  // Classic rule: Double-6 starts if dealt; otherwise highest double; otherwise highest pip tile
  for (let d = 6; d >= 0; d--) {
    for (const p of players) {
      const found = p.hand.find((t) => t.a === d && t.b === d);
      if (found) return { seat: p.seat, tileId: found.id };
    }
  }

  let bestSeat = 0;
  let bestTile = players[0]?.hand[0];
  let bestSum = -1;
  for (const p of players) {
    for (const t of p.hand) {
      const sum = tilePipSum(t);
      if (sum > bestSum) {
        bestSum = sum;
        bestSeat = p.seat;
        bestTile = t;
      }
    }
  }
  return { seat: bestSeat, tileId: bestTile?.id ?? '6-6' };
}

export function getValidSides(
  tile: DominoTile,
  leftEnd: number | null,
  rightEnd: number | null,
  boardLength: number,
): BoardSide[] {
  if (boardLength === 0 || leftEnd === null || rightEnd === null) {
    return ['left'];
  }
  const sides: BoardSide[] = [];
  if (tile.a === leftEnd || tile.b === leftEnd) {
    sides.push('left');
  }
  if (tile.a === rightEnd || tile.b === rightEnd) {
    sides.push('right');
  }
  return sides;
}

export function hasAnyValidMove(
  hand: DominoTile[],
  leftEnd: number | null,
  rightEnd: number | null,
  boardLength: number,
): boolean {
  return hand.some((t) => getValidSides(t, leftEnd, rightEnd, boardLength).length > 0);
}

export function startNewRound(
  state: DominoMatchState,
  forcedStarterSeat?: number,
  rng: () => number = Math.random,
): DominoMatchState {
  const deck = shuffleTiles(createFullSet(), rng);
  const players = state.players.map((p, idx) => ({
    ...p,
    hand: deck.slice(idx * 7, (idx + 1) * 7),
  }));
  const boneyard = deck.slice(players.length * 7);

  let starterSeat = forcedStarterSeat;
  let lastActionText = `Ronda ${state.roundNumber} iniciada`;

  if (starterSeat === undefined || starterSeat < 0 || starterSeat >= players.length) {
    const opening = findOpeningSeatAndTile(players);
    starterSeat = opening.seat;
    lastActionText = `Sale ${players[starterSeat].displayName} con la ficha más alta`;
  } else {
    lastActionText = `Sale ${players[starterSeat].displayName} (ganador anterior)`;
  }

  return {
    ...state,
    phase: 'playing',
    players,
    boneyard,
    board: [],
    leftEnd: null,
    rightEnd: null,
    currentTurnSeat: starterSeat,
    consecutivePasses: 0,
    lastActionText,
    lastRoundSummary: null,
    turnDeadlineMs: Date.now() + 25000,
  };
}

export function createMatchState(params: {
  roomCode: string;
  mode: GameMode;
  playerCount: 2 | 3 | 4;
  teamMode?: boolean;
  targetScore?: number;
  anteCoins?: number;
  players: Array<Omit<PlayerState, 'hand' | 'score' | 'seat'>>;
  rng?: () => number;
}): DominoMatchState {
  const ante = params.anteCoins ?? (params.mode === 'ranked' ? 150 : params.mode === 'tournament' ? 250 : 75);
  const isTeamMode = Boolean(params.teamMode && params.playerCount === 4);
  const basePlayers: PlayerState[] = params.players.map((p, idx) => ({
    ...p,
    seat: idx,
    hand: [],
    score: 0,
  }));

  const initialState: DominoMatchState = {
    roomCode: params.roomCode,
    mode: params.mode,
    playerCount: params.playerCount,
    teamMode: isTeamMode,
    teamScores: [0, 0],
    winnerTeam: null,
    targetScore: params.targetScore ?? 100,
    anteCoins: ante,
    potCoins: ante * basePlayers.length,
    roundNumber: 1,
    phase: 'playing',
    players: basePlayers,
    boneyard: [],
    board: [],
    leftEnd: null,
    rightEnd: null,
    currentTurnSeat: 0,
    consecutivePasses: 0,
    lastActionText: 'Mesa lista',
    lastRoundSummary: null,
    winnerSeat: null,
    turnDeadlineMs: Date.now() + 25000,
  };

  return startNewRound(initialState, undefined, params.rng);
}

export interface MoveResult {
  state: DominoMatchState;
  playedTile?: PlacedTile;
  drewTile?: DominoTile;
  passed?: boolean;
  error?: string;
}

export function playTileMove(
  state: DominoMatchState,
  seat: number,
  tileId: string,
  side: BoardSide = 'right',
): MoveResult {
  if (state.phase !== 'playing') {
    return { state, error: 'La ronda no está activa.' };
  }
  if (state.currentTurnSeat !== seat) {
    return { state, error: 'No es tu turno.' };
  }

  const player = state.players[seat];
  const tileIdx = player.hand.findIndex((t) => t.id === tileId);
  if (tileIdx === -1) {
    return { state, error: 'Ficha no encontrada en tu mano.' };
  }

  const tile = player.hand[tileIdx];
  const validSides = getValidSides(tile, state.leftEnd, state.rightEnd, state.board.length);
  if (validSides.length === 0) {
    return { state, error: 'Esa ficha no encaja en ningún extremo.' };
  }

  const chosenSide: BoardSide = validSides.includes(side) ? side : validSides[0];

  let nextBoard: PlacedTile[];
  let nextLeftEnd = state.leftEnd;
  let nextRightEnd = state.rightEnd;
  let placedTile: PlacedTile;
  const isDouble = tile.a === tile.b;

  if (state.board.length === 0) {
    placedTile = {
      tile,
      leftPip: tile.a,
      rightPip: tile.b,
      isDouble,
      placedBySeat: seat,
      chainIndex: 0,
    };
    nextBoard = [placedTile];
    nextLeftEnd = tile.a;
    nextRightEnd = tile.b;
  } else if (chosenSide === 'left') {
    const target = state.leftEnd!;
    // Right pip of this tile connects to old leftEnd; left pip becomes new leftEnd
    const rightPip = target;
    const leftPip = tile.a === target ? tile.b : tile.a;
    const minIndex = state.board[0].chainIndex;
    placedTile = {
      tile,
      leftPip,
      rightPip,
      isDouble,
      placedBySeat: seat,
      chainIndex: minIndex - 1,
    };
    nextBoard = [placedTile, ...state.board];
    nextLeftEnd = leftPip;
  } else {
    const target = state.rightEnd!;
    const leftPip = target;
    const rightPip = tile.a === target ? tile.b : tile.a;
    const maxIndex = state.board[state.board.length - 1].chainIndex;
    placedTile = {
      tile,
      leftPip,
      rightPip,
      isDouble,
      placedBySeat: seat,
      chainIndex: maxIndex + 1,
    };
    nextBoard = [...state.board, placedTile];
    nextRightEnd = rightPip;
  }

  const nextPlayers = state.players.map((p) =>
    p.seat === seat
      ? { ...p, hand: p.hand.filter((t) => t.id !== tileId) }
      : p,
  );

  // Check Domino (hand emptied)
  if (nextPlayers[seat].hand.length === 0) {
    let opponentPips = 0;
    const remainingPipsBySeat: Record<number, number> = {};
    const winTeam = (seat % 2) as 0 | 1;

    for (const p of nextPlayers) {
      const sum = handPipSum(p.hand);
      remainingPipsBySeat[p.seat] = sum;
      if (state.teamMode) {
        if (p.seat % 2 !== winTeam) {
          opponentPips += sum;
        }
      } else if (p.seat !== seat) {
        opponentPips += sum;
      }
    }

    // Capicúa check: non-double winning tile where both ends match or tile could match both ends
    const capicua =
      !isDouble &&
      state.board.length > 0 &&
      state.leftEnd !== null &&
      state.rightEnd !== null &&
      (tile.a === state.leftEnd || tile.b === state.leftEnd) &&
      (tile.a === state.rightEnd || tile.b === state.rightEnd) &&
      state.leftEnd !== state.rightEnd;

    const pointsAwarded = opponentPips + (capicua ? 25 : 0);

    if (state.teamMode) {
      const nextTeamScores: [number, number] = [...state.teamScores] as [number, number];
      nextTeamScores[winTeam] += pointsAwarded;

      const updatedPlayers = nextPlayers.map((p) => ({
        ...p,
        score: nextTeamScores[p.seat % 2],
      }));
      const didTeamWin = nextTeamScores[winTeam] >= state.targetScore;
      const pairLabel = winTeam === 0 ? 'Pareja 1' : 'Pareja 2';

      return {
        playedTile: placedTile,
        state: {
          ...state,
          players: updatedPlayers,
          teamScores: nextTeamScores,
          winnerTeam: didTeamWin ? winTeam : null,
          board: nextBoard,
          leftEnd: nextLeftEnd,
          rightEnd: nextRightEnd,
          consecutivePasses: 0,
          phase: didTeamWin ? 'match_end' : 'round_end',
          winnerSeat: didTeamWin ? seat : null,
          lastActionText: capicua
            ? `¡CAPICÚA! ${player.displayName} (${pairLabel}) cierra con [${tile.a}|${tile.b}] (+${pointsAwarded} pts)`
            : `¡DOMINÓ! ${player.displayName} (${pairLabel}) gana la ronda (+${pointsAwarded} pts)`,
          lastRoundSummary: {
            roundNumber: state.roundNumber,
            winnerSeat: seat,
            winnerName: `${player.displayName} (${pairLabel})`,
            reason: 'domino',
            pointsAwarded,
            capicua,
            remainingPipsBySeat,
          },
        },
      };
    }

    const updatedPlayers = nextPlayers.map((p) =>
      p.seat === seat ? { ...p, score: p.score + pointsAwarded } : p,
    );

    const matchWinner = updatedPlayers[seat].score >= state.targetScore ? seat : null;

    return {
      playedTile: placedTile,
      state: {
        ...state,
        players: updatedPlayers,
        board: nextBoard,
        leftEnd: nextLeftEnd,
        rightEnd: nextRightEnd,
        consecutivePasses: 0,
        phase: matchWinner !== null ? 'match_end' : 'round_end',
        winnerSeat: matchWinner,
        lastActionText: capicua
          ? `¡CAPICÚA! ${player.displayName} cierra con [${tile.a}|${tile.b}] (+${pointsAwarded} pts)`
          : `¡DOMINÓ! ${player.displayName} gana la ronda (+${pointsAwarded} pts)`,
        lastRoundSummary: {
          roundNumber: state.roundNumber,
          winnerSeat: seat,
          winnerName: player.displayName,
          reason: 'domino',
          pointsAwarded,
          capicua,
          remainingPipsBySeat,
        },
      },
    };
  }

  const nextSeat = (seat + 1) % nextPlayers.length;
  return {
    playedTile: placedTile,
    state: {
      ...state,
      players: nextPlayers,
      board: nextBoard,
      leftEnd: nextLeftEnd,
      rightEnd: nextRightEnd,
      currentTurnSeat: nextSeat,
      consecutivePasses: 0,
      lastActionText: `${player.displayName} jugó [${tile.a}|${tile.b}]`,
      turnDeadlineMs: Date.now() + 25000,
    },
  };
}

export function drawFromBoneyardMove(state: DominoMatchState, seat: number): MoveResult {
  if (state.phase !== 'playing') {
    return { state, error: 'La ronda no está activa.' };
  }
  if (state.currentTurnSeat !== seat) {
    return { state, error: 'No es tu turno.' };
  }
  const player = state.players[seat];
  if (hasAnyValidMove(player.hand, state.leftEnd, state.rightEnd, state.board.length)) {
    return { state, error: 'Tienes una jugada válida; no necesitas robar del pozo.' };
  }
  if (state.boneyard.length === 0) {
    return { state, error: 'El pozo está vacío.' };
  }

  const [drawn, ...restBoneyard] = state.boneyard;
  const nextPlayers = state.players.map((p) =>
    p.seat === seat ? { ...p, hand: [...p.hand, drawn] } : p,
  );

  return {
    drewTile: drawn,
    state: {
      ...state,
      players: nextPlayers,
      boneyard: restBoneyard,
      lastActionText: `${player.displayName} robó del pozo (${restBoneyard.length} restantes)`,
      turnDeadlineMs: Date.now() + 25000,
    },
  };
}

export function passTurnMove(state: DominoMatchState, seat: number): MoveResult {
  if (state.phase !== 'playing') {
    return { state, error: 'La ronda no está activa.' };
  }
  if (state.currentTurnSeat !== seat) {
    return { state, error: 'No es tu turno.' };
  }
  const player = state.players[seat];
  if (hasAnyValidMove(player.hand, state.leftEnd, state.rightEnd, state.board.length)) {
    return { state, error: 'Tienes fichas válidas para jugar.' };
  }
  if (state.boneyard.length > 0) {
    return { state, error: 'Debes robar del pozo antes de pasar.' };
  }

  const nextPasses = state.consecutivePasses + 1;

  // Check Trancado (Blocked game)
  if (nextPasses >= state.players.length) {
    const remainingPipsBySeat: Record<number, number> = {};
    for (const p of state.players) {
      remainingPipsBySeat[p.seat] = handPipSum(p.hand);
    }

    if (state.teamMode && state.players.length === 4) {
      const team0Pips = (remainingPipsBySeat[0] ?? 0) + (remainingPipsBySeat[2] ?? 0);
      const team1Pips = (remainingPipsBySeat[1] ?? 0) + (remainingPipsBySeat[3] ?? 0);

      if (team0Pips !== team1Pips) {
        const winTeam: 0 | 1 = team0Pips < team1Pips ? 0 : 1;
        const pointsAwarded = winTeam === 0 ? team1Pips : team0Pips;
        const winPairLabel = winTeam === 0 ? 'Pareja 1' : 'Pareja 2';
        const winSeat = winTeam;
        const nextTeamScores: [number, number] = [...state.teamScores] as [number, number];
        nextTeamScores[winTeam] += pointsAwarded;
        const updatedPlayers = state.players.map((p) => ({
          ...p,
          score: nextTeamScores[p.seat % 2],
        }));
        const didTeamWin = nextTeamScores[winTeam] >= state.targetScore;

        return {
          passed: true,
          state: {
            ...state,
            players: updatedPlayers,
            teamScores: nextTeamScores,
            winnerTeam: didTeamWin ? winTeam : null,
            consecutivePasses: nextPasses,
            phase: didTeamWin ? 'match_end' : 'round_end',
            winnerSeat: didTeamWin ? winSeat : null,
            lastActionText: `¡TRANCA! Gana ${winPairLabel} (${Math.min(team0Pips, team1Pips)} vs ${Math.max(team0Pips, team1Pips)} pts, +${pointsAwarded})`,
            lastRoundSummary: {
              roundNumber: state.roundNumber,
              winnerSeat: winSeat,
              winnerName: winPairLabel,
              reason: 'blocked',
              pointsAwarded,
              capicua: false,
              remainingPipsBySeat,
            },
          },
        };
      }

      return {
        passed: true,
        state: {
          ...state,
          consecutivePasses: nextPasses,
          phase: 'round_end',
          lastActionText: `¡TRANCA EMPATADA! (${team0Pips} pts por pareja)`,
          lastRoundSummary: {
            roundNumber: state.roundNumber,
            winnerSeat: null,
            winnerName: 'Empate',
            reason: 'tie_blocked',
            pointsAwarded: 0,
            capicua: false,
            remainingPipsBySeat,
          },
        },
      };
    }

    let minPips = Infinity;
    let minSeats: number[] = [];

    for (const p of state.players) {
      const pips = remainingPipsBySeat[p.seat];
      if (pips < minPips) {
        minPips = pips;
        minSeats = [p.seat];
      } else if (pips === minPips) {
        minSeats.push(p.seat);
      }
    }

    if (minSeats.length === 1) {
      const winnerSeat = minSeats[0];
      let pointsAwarded = 0;
      for (const p of state.players) {
        if (p.seat !== winnerSeat) {
          pointsAwarded += remainingPipsBySeat[p.seat];
        }
      }
      const updatedPlayers = state.players.map((p) =>
        p.seat === winnerSeat ? { ...p, score: p.score + pointsAwarded } : p,
      );
      const matchWinner = updatedPlayers[winnerSeat].score >= state.targetScore ? winnerSeat : null;

      return {
        passed: true,
        state: {
          ...state,
          players: updatedPlayers,
          consecutivePasses: nextPasses,
          phase: matchWinner !== null ? 'match_end' : 'round_end',
          winnerSeat: matchWinner,
          lastActionText: `¡TRANCA! Gana ${updatedPlayers[winnerSeat].displayName} con ${minPips} pts en mano (+${pointsAwarded})`,
          lastRoundSummary: {
            roundNumber: state.roundNumber,
            winnerSeat,
            winnerName: updatedPlayers[winnerSeat].displayName,
            reason: 'blocked',
            pointsAwarded,
            capicua: false,
            remainingPipsBySeat,
          },
        },
      };
    }

    return {
      passed: true,
      state: {
        ...state,
        consecutivePasses: nextPasses,
        phase: 'round_end',
        lastActionText: `¡TRANCA EMPATADA! (${minPips} pts en mano)`,
        lastRoundSummary: {
          roundNumber: state.roundNumber,
          winnerSeat: null,
          winnerName: 'Empate',
          reason: 'tie_blocked',
          pointsAwarded: 0,
          capicua: false,
          remainingPipsBySeat,
        },
      },
    };
  }

  const nextSeat = (seat + 1) % state.players.length;
  return {
    passed: true,
    state: {
      ...state,
      currentTurnSeat: nextSeat,
      consecutivePasses: nextPasses,
      lastActionText: `${player.displayName} pasó turno`,
      turnDeadlineMs: Date.now() + 25000,
    },
  };
}

export function advanceToNextRound(
  state: DominoMatchState,
  rng: () => number = Math.random,
): DominoMatchState {
  const nextRoundState: DominoMatchState = {
    ...state,
    roundNumber: state.roundNumber + 1,
  };
  const forcedStarter = state.lastRoundSummary?.winnerSeat ?? undefined;
  return startNewRound(nextRoundState, forcedStarter ?? undefined, rng);
}

export function chooseBestBotMove(
  state: DominoMatchState,
  seat: number,
): { action: 'play'; tileId: string; side: BoardSide } | { action: 'draw' } | { action: 'pass' } {
  const player = state.players[seat];
  const candidates: Array<{ tile: DominoTile; side: BoardSide; score: number }> = [];

  // Count suit frequencies in bot's hand to preserve strong suits
  const suitCounts = [0, 0, 0, 0, 0, 0, 0];
  for (const t of player.hand) {
    suitCounts[t.a]++;
    if (t.a !== t.b) suitCounts[t.b]++;
  }

  for (const tile of player.hand) {
    const sides = getValidSides(tile, state.leftEnd, state.rightEnd, state.board.length);
    for (const side of sides) {
      let score = tilePipSum(tile) * 2;
      if (tile.a === tile.b) score += 14; // Shed doubles early
      const newEnd =
        state.board.length === 0
          ? tile.a
          : side === 'left'
            ? tile.a === state.leftEnd
              ? tile.b
              : tile.a
            : tile.a === state.rightEnd
              ? tile.b
              : tile.a;
      score += suitCounts[newEnd] * 3;
      candidates.push({ tile, side, score });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return {
      action: 'play',
      tileId: candidates[0].tile.id,
      side: candidates[0].side,
    };
  }

  if (state.boneyard.length > 0) {
    return { action: 'draw' };
  }
  return { action: 'pass' };
}

export function computeEloDelta(winnerElo: number, avgLoserElo: number, isWinner: boolean): number {
  const k = 32;
  const expected = 1 / (1 + Math.pow(10, (avgLoserElo - winnerElo) / 400));
  return Math.round(k * ((isWinner ? 1 : 0) - expected));
}

export function computeLevelProgress(xp: number): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPct: number;
} {
  const level = Math.max(1, Math.floor(Math.sqrt(xp / 100)) + 1);
  const currentFloor = Math.pow(level - 1, 2) * 100;
  const nextFloor = Math.pow(level, 2) * 100;
  const span = Math.max(1, nextFloor - currentFloor);
  const progressPct = Math.min(100, Math.max(0, Math.round(((xp - currentFloor) / span) * 100)));
  return {
    level,
    currentLevelXp: xp - currentFloor,
    nextLevelXp: span,
    progressPct,
  };
}

export type ChainDir = 'R' | 'L' | 'D' | 'U';

export interface BoardTileTransform {
  tile: PlacedTile;
  x: number;
  y: number;
  width: number;
  height: number;
  orientation: 'horizontal' | 'vertical';
  firstHalfPip: number;
  secondHalfPip: number;
}

export interface BoardEndPreview {
  x: number;
  y: number;
  width: number;
  height: number;
  orientation: 'horizontal' | 'vertical';
  firstHalfPip: number;
  secondHalfPip: number;
}

export interface BoardEndAnchor {
  side: BoardSide;
  pip: number;
  dir: ChainDir;
  edgeX: number;
  edgeY: number;
  previewForTile: (tile: DominoTile) => BoardEndPreview;
}

export interface BoardLayoutResult {
  tiles: BoardTileTransform[];
  leftEnd: BoardEndAnchor | null;
  rightEnd: BoardEndAnchor | null;
}

interface BranchTip {
  dir: ChainDir;
  edgeX: number;
  edgeY: number;
  lastWasDouble: boolean;
  turnTravel: number;
  nextHorizDir: 'R' | 'L';
}

function stepBranchTip(
  currentTip: BranchTip,
  isDouble: boolean,
  inwardPip: number,
  outwardPip: number,
  branch: 'left' | 'right',
  maxHalfX: number,
): { transform: Omit<BoardTileTransform, 'tile'>; nextTip: BranchTip } {
  let tip = { ...currentTip };

  // 90-degree turn from horizontal row into vertical bridge
  if (tip.dir === 'R' || tip.dir === 'L') {
    const pastLimit = tip.dir === 'R' ? tip.edgeX >= maxHalfX : tip.edgeX <= -maxHalfX;
    if (pastLimit && !isDouble && !tip.lastWasDouble) {
      const turnDir: ChainDir = branch === 'right' ? 'D' : 'U';
      const oldDir = tip.dir;
      tip = {
        dir: turnDir,
        edgeX: tip.edgeX + (oldDir === 'R' ? -0.5 : 0.5),
        edgeY: tip.edgeY + (turnDir === 'D' ? 0.5 : -0.5),
        lastWasDouble: false,
        turnTravel: 0,
        nextHorizDir: oldDir === 'R' ? 'L' : 'R',
      };
    }
  } else {
    // 90-degree turn from vertical bridge back into horizontal row
    if (tip.turnTravel >= 3.0 && !isDouble && !tip.lastWasDouble) {
      const oldDir = tip.dir;
      const newDir = tip.nextHorizDir;
      tip = {
        dir: newDir,
        edgeX: tip.edgeX + (newDir === 'R' ? 0.5 : -0.5),
        edgeY: tip.edgeY + (oldDir === 'D' ? -0.5 : 0.5),
        lastWasDouble: false,
        turnTravel: 0,
        nextHorizDir: newDir,
      };
    }
  }

  let x = tip.edgeX;
  let y = tip.edgeY;
  let width = 2;
  let height = 1;
  let orientation: 'horizontal' | 'vertical' = 'horizontal';
  let firstHalfPip = inwardPip;
  let secondHalfPip = outwardPip;
  const nextTip: BranchTip = { ...tip, lastWasDouble: isDouble };

  if (isDouble) {
    if (tip.dir === 'R' || tip.dir === 'L') {
      orientation = 'vertical';
      width = 1;
      height = 2;
      x = tip.edgeX + (tip.dir === 'R' ? 0.5 : -0.5);
      y = tip.edgeY;
      nextTip.edgeX = tip.edgeX + (tip.dir === 'R' ? 1 : -1);
    } else {
      orientation = 'horizontal';
      width = 2;
      height = 1;
      x = tip.edgeX;
      y = tip.edgeY + (tip.dir === 'D' ? 0.5 : -0.5);
      nextTip.edgeY = tip.edgeY + (tip.dir === 'D' ? 1 : -1);
      nextTip.turnTravel = tip.turnTravel + 1;
    }
    firstHalfPip = inwardPip;
    secondHalfPip = outwardPip;
  } else {
    if (tip.dir === 'R') {
      orientation = 'horizontal';
      width = 2;
      height = 1;
      x = tip.edgeX + 1;
      y = tip.edgeY;
      firstHalfPip = inwardPip;
      secondHalfPip = outwardPip;
      nextTip.edgeX = tip.edgeX + 2;
    } else if (tip.dir === 'L') {
      orientation = 'horizontal';
      width = 2;
      height = 1;
      x = tip.edgeX - 1;
      y = tip.edgeY;
      firstHalfPip = outwardPip;
      secondHalfPip = inwardPip;
      nextTip.edgeX = tip.edgeX - 2;
    } else if (tip.dir === 'D') {
      orientation = 'vertical';
      width = 1;
      height = 2;
      x = tip.edgeX;
      y = tip.edgeY + 1;
      firstHalfPip = inwardPip;
      secondHalfPip = outwardPip;
      nextTip.edgeY = tip.edgeY + 2;
      nextTip.turnTravel = tip.turnTravel + 2;
    } else {
      orientation = 'vertical';
      width = 1;
      height = 2;
      x = tip.edgeX;
      y = tip.edgeY - 1;
      firstHalfPip = outwardPip;
      secondHalfPip = inwardPip;
      nextTip.edgeY = tip.edgeY - 2;
      nextTip.turnTravel = tip.turnTravel + 2;
    }
  }

  return {
    transform: {
      x,
      y,
      width,
      height,
      orientation,
      firstHalfPip,
      secondHalfPip,
    },
    nextTip,
  };
}

/**
 * Deterministic zero-gap, zero-overlap 2D snaking domino layout in half-square units (U),
 * where every non-double tile is 2x1 (or 1x2) and every double is perpendicular (1x2 or 2x1).
 */
export function computeBoardLayoutWithEnds(board: PlacedTile[]): BoardLayoutResult {
  if (board.length === 0) {
    return { tiles: [], leftEnd: null, rightEnd: null };
  }

  const maxHalfX = 6.0;
  const anchorIdx = board.findIndex((p) => p.chainIndex === 0);
  const centerIdx = anchorIdx >= 0 ? anchorIdx : 0;
  const anchor = board[centerIdx];

  const anchorTransform: BoardTileTransform = anchor.isDouble
    ? {
        tile: anchor,
        x: 0,
        y: 0,
        width: 1,
        height: 2,
        orientation: 'vertical',
        firstHalfPip: anchor.leftPip,
        secondHalfPip: anchor.rightPip,
      }
    : {
        tile: anchor,
        x: 0,
        y: 0,
        width: 2,
        height: 1,
        orientation: 'horizontal',
        firstHalfPip: anchor.leftPip,
        secondHalfPip: anchor.rightPip,
      };

  const results: BoardTileTransform[] = [anchorTransform];

  let rightTip: BranchTip = {
    dir: 'R',
    edgeX: anchor.isDouble ? 0.5 : 1.0,
    edgeY: 0,
    lastWasDouble: anchor.isDouble,
    turnTravel: 0,
    nextHorizDir: 'L',
  };
  let rightOpenPip = anchor.rightPip;

  for (let i = centerIdx + 1; i < board.length; i++) {
    const item = board[i];
    const step = stepBranchTip(
      rightTip,
      item.isDouble,
      item.leftPip,
      item.rightPip,
      'right',
      maxHalfX,
    );
    results.push({ tile: item, ...step.transform });
    rightTip = step.nextTip;
    rightOpenPip = item.rightPip;
  }

  let leftTip: BranchTip = {
    dir: 'L',
    edgeX: anchor.isDouble ? -0.5 : -1.0,
    edgeY: 0,
    lastWasDouble: anchor.isDouble,
    turnTravel: 0,
    nextHorizDir: 'R',
  };
  let leftOpenPip = anchor.leftPip;

  for (let i = centerIdx - 1; i >= 0; i--) {
    const item = board[i];
    const step = stepBranchTip(
      leftTip,
      item.isDouble,
      item.rightPip,
      item.leftPip,
      'left',
      maxHalfX,
    );
    results.unshift({ tile: item, ...step.transform });
    leftTip = step.nextTip;
    leftOpenPip = item.leftPip;
  }

  const finalRightTip = { ...rightTip };
  const finalLeftTip = { ...leftTip };

  return {
    tiles: results,
    leftEnd: {
      side: 'left',
      pip: leftOpenPip,
      dir: finalLeftTip.dir,
      edgeX: finalLeftTip.edgeX,
      edgeY: finalLeftTip.edgeY,
      previewForTile: (tile: DominoTile) => {
        const inward = leftOpenPip;
        const outward = tile.a === leftOpenPip ? tile.b : tile.a;
        return stepBranchTip(
          finalLeftTip,
          tile.a === tile.b,
          inward,
          outward,
          'left',
          maxHalfX,
        ).transform;
      },
    },
    rightEnd: {
      side: 'right',
      pip: rightOpenPip,
      dir: finalRightTip.dir,
      edgeX: finalRightTip.edgeX,
      edgeY: finalRightTip.edgeY,
      previewForTile: (tile: DominoTile) => {
        const inward = rightOpenPip;
        const outward = tile.a === rightOpenPip ? tile.b : tile.a;
        return stepBranchTip(
          finalRightTip,
          tile.a === tile.b,
          inward,
          outward,
          'right',
          maxHalfX,
        ).transform;
      },
    },
  };
}

export function computeBoardLayout(board: PlacedTile[]): BoardTileTransform[] {
  return computeBoardLayoutWithEnds(board).tiles;
}

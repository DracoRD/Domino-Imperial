import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { type AuthRequest, optionalAuth, requireAuth } from './src/middleware/auth.ts';
import {
  adminCreateTournament,
  adminUpdateUser,
  claimDailyCoins,
  ensureDatabaseSchema,
  ensureDefaultTournaments,
  ensureInitialAdminUser,
  getAdminOverview,
  getAppSetting,
  getLeaderboard,
  getOrCreateUser,
  getRecentMatchesForUser,
  getUserByUid,
  joinTournament,
  listTournaments,
  PRIMARY_ADMIN_EMAIL,
  purchaseCosmetic,
  recordMatchResult,
  setAppSetting,
  updateUserProfile,
} from './src/db/users.ts';
import { DOMINO_SKINS, TABLE_THEMES } from './src/game/catalog.ts';
import {
  advanceToNextRound,
  type BoardSide,
  chooseBestBotMove,
  computeEloDelta,
  createMatchState,
  type DominoMatchState,
  drawFromBoneyardMove,
  type GameMode,
  passTurnMove,
  playTileMove,
} from './src/game/dominoEngine.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// ============================================================================
// Server-Authoritative Multiplayer Rooms
// ============================================================================

export interface TurnMusicTrack {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string;
  previewUrl: string;
  pickedBy: string;
  assignedAt?: number;
}

interface RoomSeat {
  seat: number;
  uid: string;
  displayName: string;
  avatarUrl: string;
  isBot: boolean;
  connected: boolean;
  voiceActive?: boolean;
  voiceMuted?: boolean;
  elo: number;
  rankTier: string;
  level: number;
  activeSkin: string;
  ws?: WebSocket;
}

interface ServerRoom {
  roomCode: string;
  title: string;
  mode: GameMode;
  playerCount: 2 | 3 | 4;
  teamMode: boolean;
  targetScore: number;
  anteCoins: number;
  hostUid: string;
  seats: RoomSeat[];
  turnMusicBySeat: Record<number, TurnMusicTrack>;
  match: DominoMatchState | null;
  botTimer?: NodeJS.Timeout;
  recordedMatch: boolean;
  createdAt: number;
}

const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ADMIN_PASSCODE_SETTING_KEY = 'admin_passcode_hash';

function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasscodeHash(passcode: string, storedHash: string): boolean {
  const [salt, hex] = storedHash.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(passcode, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function timingSafeComparePlain(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signAdminSessionToken(uid: string, email: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid, email, role: 'admin', exp: Date.now() + 1000 * 60 * 60 * 12 }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  return `adm.${payload}.${sig}`;
}

function verifyAdminSessionToken(token: string): { uid: string; email: string } | null {
  if (!token.startsWith('adm.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (parsed.role !== 'admin' || !parsed.exp || parsed.exp < Date.now()) return null;
    return { uid: String(parsed.uid), email: String(parsed.email) };
  } catch {
    return null;
  }
}

async function resolveAdminIdentity(req: Request): Promise<{ uid: string; email: string } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();

  if (token.startsWith('adm.')) {
    return verifyAdminSessionToken(token);
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const dbUser = await getUserByUid(decoded.uid);
    if (
      dbUser?.role === 'admin' ||
      (decoded.email && decoded.email.toLowerCase() === PRIMARY_ADMIN_EMAIL)
    ) {
      return { uid: decoded.uid, email: decoded.email || PRIMARY_ADMIN_EMAIL };
    }
  } catch {
    return null;
  }
  return null;
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const admin = await resolveAdminIdentity(req);
  if (!admin) {
    return res.status(403).json({ error: 'Acceso restringido a administradores.' });
  }
  (req as AuthRequest & { adminUser?: { uid: string; email: string } }).adminUser = admin;
  next();
}

const rooms = new Map<string, ServerRoom>();

const BOT_PROFILES = [
  { name: 'Mateo Habana', elo: 1080, tier: 'Plata', level: 4, skin: 'ivory_classic' },
  { name: 'Sofía Reina', elo: 1240, tier: 'Oro', level: 7, skin: 'obsidian_gold' },
  { name: 'Don Carlos', elo: 1460, tier: 'Platino', level: 11, skin: 'jade_imperial' },
  { name: 'Valeria Cruz', elo: 1120, tier: 'Plata', level: 5, skin: 'amber_carey' },
];

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'DOM-';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function sanitizeMatchForPlayer(match: DominoMatchState, viewerUid: string) {
  return {
    ...match,
    boneyardCount: match.boneyard.length,
    boneyard: [], // Hide boneyard tile identities from clients
    players: match.players.map((p) => {
      const revealHand = p.uid === viewerUid || match.phase === 'round_end' || match.phase === 'match_end';
      return {
        ...p,
        handCount: p.hand.length,
        hand: revealHand ? p.hand : [],
      };
    }),
  };
}

function broadcastRoomState(room: ServerRoom) {
  for (const seat of room.seats) {
    if (seat.ws && seat.ws.readyState === WebSocket.OPEN) {
      seat.ws.send(
        JSON.stringify({
          type: 'room_state',
          room: {
            roomCode: room.roomCode,
            title: room.title,
            mode: room.mode,
            playerCount: room.playerCount,
            teamMode: room.teamMode,
            targetScore: room.targetScore,
            anteCoins: room.anteCoins,
            hostUid: room.hostUid,
            seats: room.seats.map(({ ws: _ws, ...rest }) => rest),
            turnMusicBySeat: room.turnMusicBySeat,
            match: room.match ? sanitizeMatchForPlayer(room.match, seat.uid) : null,
          },
        }),
      );
    }
  }
}

function broadcastToRoom(room: ServerRoom, payload: Record<string, unknown>) {
  const msg = JSON.stringify(payload);
  for (const seat of room.seats) {
    if (seat.ws && seat.ws.readyState === WebSocket.OPEN) {
      seat.ws.send(msg);
    }
  }
}

async function finalizeMatchPersistence(room: ServerRoom) {
  if (!room.match || room.match.phase !== 'match_end' || room.recordedMatch) return;
  room.recordedMatch = true;
  const match = room.match;
  const winnerSeat = match.winnerSeat ?? 0;
  const winner = match.players[winnerSeat];

  const isWinnerFn = (p: (typeof match.players)[number]) =>
    match.teamMode && match.winnerTeam !== null
      ? p.seat % 2 === match.winnerTeam
      : p.seat === winnerSeat;

  const winners = match.players.filter(isWinnerFn);
  const losers = match.players.filter((p) => !isWinnerFn(p));

  const nonWinnerAvgElo =
    losers.reduce((sum, p) => sum + p.elo, 0) / Math.max(1, losers.length);

  const playerRecords = match.players.map((p) => {
    const isWinner = isWinnerFn(p);
    const shareDivisor = Math.max(1, winners.length);
    const netPotShare = Math.round(match.potCoins / shareDivisor) - match.anteCoins + 80;
    const coinDelta = isWinner ? netPotShare : -match.anteCoins;
    const xpDelta = isWinner ? 140 : 45;
    const eloDelta =
      match.mode === 'ranked' || match.mode === 'tournament'
        ? computeEloDelta(p.elo, isWinner ? nonWinnerAvgElo : winner.elo, isWinner)
        : isWinner
          ? 8
          : 0;
    return {
      uid: p.uid,
      displayName: p.displayName,
      seat: p.seat,
      score: p.score,
      isWinner,
      isBot: p.isBot,
      coinDelta,
      xpDelta,
      eloDelta,
    };
  });

  const winnerRecord = playerRecords[winnerSeat];
  broadcastToRoom(room, {
    type: 'match_rewards',
    rewards: playerRecords.map((r) => ({
      uid: r.uid,
      coinDelta: r.coinDelta,
      xpDelta: r.xpDelta,
      eloDelta: r.eloDelta,
    })),
  });

  try {
    await recordMatchResult({
      roomCode: room.roomCode,
      mode: room.mode,
      winnerUid: winner.uid,
      winnerName: winner.displayName,
      potCoins: match.potCoins,
      eloDelta: winnerRecord?.eloDelta ?? 0,
      roundsPlayed: match.roundNumber,
      winReason: match.lastRoundSummary?.reason ?? 'domino',
      players: playerRecords,
    });
  } catch (err) {
    console.error('Failed to persist match result:', err);
  }
}

function scheduleBotTurnIfNeeded(room: ServerRoom) {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = undefined;
  }
  const match = room.match;
  if (!match || match.phase !== 'playing') return;

  const activePlayer = match.players[match.currentTurnSeat];
  if (!activePlayer || !activePlayer.isBot) return;

  room.botTimer = setTimeout(async () => {
    if (!room.match || room.match.phase !== 'playing') return;
    if (room.match.currentTurnSeat !== activePlayer.seat) return;

    const decision = chooseBestBotMove(room.match, activePlayer.seat);
    let result;
    if (decision.action === 'play') {
      result = playTileMove(room.match, activePlayer.seat, decision.tileId, decision.side);
      if (!result.error && result.playedTile) {
        broadcastToRoom(room, {
          type: 'tile_played',
          seat: activePlayer.seat,
          tile: result.playedTile,
          capicua: result.state.lastRoundSummary?.capicua ?? false,
        });
      }
    } else if (decision.action === 'draw') {
      result = drawFromBoneyardMove(room.match, activePlayer.seat);
    } else {
      result = passTurnMove(room.match, activePlayer.seat);
      broadcastToRoom(room, { type: 'player_passed', seat: activePlayer.seat });
    }

    if (result && !result.error) {
      room.match = result.state;
      broadcastRoomState(room);
      if (room.match.phase === 'match_end') {
        await finalizeMatchPersistence(room);
      } else {
        scheduleBotTurnIfNeeded(room);
      }
    }
  }, 850);
}

function startMatchWithBots(room: ServerRoom) {
  const filledSeats: RoomSeat[] = [...room.seats];
  let botIdx = 0;
  while (filledSeats.length < room.playerCount) {
    const profile = BOT_PROFILES[botIdx % BOT_PROFILES.length];
    filledSeats.push({
      seat: filledSeats.length,
      uid: `bot_${room.roomCode}_${filledSeats.length}`,
      displayName: profile.name,
      avatarUrl: '',
      isBot: true,
      connected: true,
      elo: profile.elo,
      rankTier: profile.tier,
      level: profile.level,
      activeSkin: profile.skin,
    });
    botIdx++;
  }
  room.seats = filledSeats.map((s, idx) => ({ ...s, seat: idx }));
  room.recordedMatch = false;
  room.match = createMatchState({
    roomCode: room.roomCode,
    mode: room.mode,
    playerCount: room.playerCount,
    teamMode: room.teamMode,
    targetScore: room.targetScore,
    anteCoins: room.anteCoins,
    players: room.seats.map(({ ws: _ws, ...rest }) => rest),
  });
  broadcastRoomState(room);
  scheduleBotTurnIfNeeded(room);
}

// ============================================================================
// Express App & Routes
// ============================================================================

async function startServer() {
  try {
    await ensureDatabaseSchema();
  } catch (err) {
    console.error('Database schema check warning:', err);
  }
  try {
    await ensureDefaultTournaments();
  } catch (err) {
    console.error('Default tournaments seed warning:', err);
  }
  try {
    await ensureInitialAdminUser();
  } catch (err) {
    console.error('Initial admin seed warning:', err);
  }

  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/auth/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const u = req.user!;
      const profile = await getOrCreateUser(
        u.uid,
        u.email || `${u.uid}@domino.club`,
        u.name || req.body?.displayName,
        u.picture || '',
      );
      res.json({ user: profile });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error al sincronizar usuario' });
    }
  });

  app.get('/api/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const u = req.user!;
      const profile = await getOrCreateUser(
        u.uid,
        u.email || `${u.uid}@domino.club`,
        u.name,
        u.picture,
      );
      const recentMatches = await getRecentMatchesForUser(u.uid, 10);
      res.json({ user: profile, recentMatches });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error al obtener perfil' });
    }
  });

  app.patch('/api/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const updated = await updateUserProfile(req.user!.uid, {
        displayName: req.body?.displayName,
        avatarUrl: req.body?.avatarUrl,
        activeSkin: req.body?.activeSkin,
        activeTableTheme: req.body?.activeTableTheme,
      });
      if (!updated) return res.status(404).json({ error: 'Usuario no encontrado' });
      res.json({ user: updated });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error al actualizar perfil' });
    }
  });

  app.post('/api/profile/daily', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await claimDailyCoins(req.user!.uid);
      if (!result) return res.status(404).json({ error: 'Usuario no encontrado' });
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error al reclamar recompensa' });
    }
  });

  app.post('/api/shop/buy', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { kind, itemId } = req.body as { kind: 'skin' | 'theme'; itemId: string };
      const catalogItem =
        kind === 'skin'
          ? DOMINO_SKINS.find((s) => s.id === itemId)
          : TABLE_THEMES.find((t) => t.id === itemId);

      if (!catalogItem) {
        return res.status(400).json({ error: 'Artículo no válido' });
      }
      const result = await purchaseCosmetic(req.user!.uid, kind, itemId, catalogItem.cost);
      res.json(result);
    } catch (error: any) {
      const status = error.message === 'Monedas insuficientes' ? 400 : 500;
      res.status(status).json({ error: error.message || 'Error al comprar artículo' });
    }
  });

  app.get('/api/leaderboard', async (_req, res) => {
    try {
      const leaders = await getLeaderboard(20);
      res.json({ leaders });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error al cargar clasificación' });
    }
  });

  app.get('/api/tournaments', async (_req, res) => {
    try {
      const list = await listTournaments();
      res.json({ tournaments: list });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error al cargar torneos' });
    }
  });

  app.post('/api/tournaments/:id/join', requireAuth, async (req: AuthRequest, res) => {
    try {
      const tournamentId = Number(req.params.id);
      if (!Number.isFinite(tournamentId)) {
        return res.status(400).json({ error: 'ID de torneo inválido' });
      }
      const dbUser = await getUserByUid(req.user!.uid);
      const result = await joinTournament(
        tournamentId,
        req.user!.uid,
        dbUser?.displayName || req.user!.name || 'Jugador',
      );
      const updatedUser = await getUserByUid(req.user!.uid);
      res.json({ ...result, user: updatedUser });
    } catch (error: any) {
      const status =
        error.message?.includes('Monedas insuficientes') || error.message?.includes('Inicia sesión')
          ? 400
          : 500;
      res.status(status).json({ error: error.message || 'Error al inscribirse al torneo' });
    }
  });

  app.get('/api/rooms', optionalAuth, (_req, res) => {
    const activeRooms = Array.from(rooms.values())
      .filter((r) => r.mode !== 'private' && (!r.match || r.match.phase === 'waiting'))
      .map((r) => ({
        roomCode: r.roomCode,
        title: r.title,
        mode: r.mode,
        playerCount: r.playerCount,
        teamMode: r.teamMode,
        currentPlayers: r.seats.length,
        anteCoins: r.anteCoins,
        targetScore: r.targetScore,
      }));
    res.json({ rooms: activeRooms });
  });

  // Admin Auth & Management Endpoints
  app.get('/api/admin/status', async (req, res) => {
    try {
      const envCode = (process.env.ADMIN_PASSCODE || '').trim();
      const storedHash = await getAppSetting(ADMIN_PASSCODE_SETTING_KEY);
      const adminIdentity = await resolveAdminIdentity(req);
      res.json({
        configured: Boolean(envCode || storedHash),
        isAdmin: Boolean(adminIdentity),
        adminEmail: PRIMARY_ADMIN_EMAIL,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error consultando estado admin' });
    }
  });

  app.post('/api/admin/bootstrap', async (req, res) => {
    try {
      const envCode = (process.env.ADMIN_PASSCODE || '').trim();
      const storedHash = await getAppSetting(ADMIN_PASSCODE_SETTING_KEY);
      if (envCode || storedHash) {
        return res.status(409).json({ error: 'La clave de administrador ya fue configurada.' });
      }
      const passcode = String(req.body?.passcode || '');
      if (passcode.length < 6) {
        return res.status(400).json({ error: 'La clave debe tener al menos 6 caracteres.' });
      }
      await setAppSetting(ADMIN_PASSCODE_SETTING_KEY, hashPasscode(passcode));
      const adminProfile = await ensureInitialAdminUser();
      const adminToken = signAdminSessionToken(
        adminProfile?.uid || 'admin_imperial',
        adminProfile?.email || PRIMARY_ADMIN_EMAIL,
      );
      res.json({ adminToken, adminProfile });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'No se pudo configurar el administrador.' });
    }
  });

  app.post('/api/admin/login', async (req, res) => {
    try {
      const passcode = String(req.body?.passcode || '');
      const envCode = (process.env.ADMIN_PASSCODE || '').trim();
      const storedHash = await getAppSetting(ADMIN_PASSCODE_SETTING_KEY);

      let valid = false;
      if (envCode) {
        valid = timingSafeComparePlain(passcode, envCode);
      } else if (storedHash) {
        valid = verifyPasscodeHash(passcode, storedHash);
      } else {
        return res.status(400).json({ error: 'Configura la clave inicial de administrador primero.' });
      }

      if (!valid) {
        return res.status(401).json({ error: 'Clave de administrador incorrecta.' });
      }

      const adminProfile = await ensureInitialAdminUser();
      const adminToken = signAdminSessionToken(
        adminProfile?.uid || 'admin_imperial',
        adminProfile?.email || PRIMARY_ADMIN_EMAIL,
      );
      res.json({ adminToken, adminProfile });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error iniciando sesión admin.' });
    }
  });

  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    try {
      const overview = await getAdminOverview();
      const activeRooms = Array.from(rooms.values()).map((r) => ({
        roomCode: r.roomCode,
        title: r.title,
        mode: r.mode,
        playerCount: r.playerCount,
        teamMode: r.teamMode,
        connectedPlayers: r.seats.filter((s) => !s.isBot && s.connected).length,
        phase: r.match?.phase || 'waiting',
        targetScore: r.targetScore,
      }));
      res.json({ ...overview, activeRooms });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error cargando panel admin' });
    }
  });

  app.patch('/api/admin/users/:uid', requireAdmin, async (req, res) => {
    try {
      const targetUid = String(req.params.uid || '').trim();
      const updated = await adminUpdateUser(targetUid, {
        coins: req.body?.coins !== undefined ? Number(req.body.coins) : undefined,
        elo: req.body?.elo !== undefined ? Number(req.body.elo) : undefined,
        role: req.body?.role === 'admin' ? 'admin' : req.body?.role === 'user' ? 'user' : undefined,
      });
      if (!updated) return res.status(404).json({ error: 'Usuario no encontrado' });
      res.json({ user: updated });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error actualizando usuario' });
    }
  });

  app.post('/api/admin/tournaments', requireAdmin, async (req, res) => {
    try {
      const created = await adminCreateTournament({
        name: String(req.body?.name || 'Torneo Imperial'),
        tier: String(req.body?.tier || 'Oro'),
        entryFee: Number(req.body?.entryFee || 200),
        prizePool: Number(req.body?.prizePool || 2000),
      });
      res.json({ tournament: created });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Error creando torneo' });
    }
  });

  app.delete('/api/admin/rooms/:roomCode', requireAdmin, (req, res) => {
    const code = String(req.params.roomCode || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return res.status(404).json({ error: 'Sala no encontrada' });
    if (room.botTimer) clearTimeout(room.botTimer);
    broadcastToRoom(room, { type: 'error', message: 'La sala fue cerrada por un administrador.' });
    rooms.delete(code);
    res.json({ ok: true });
  });

  // Live Music Search for in-match Turn DJ (iTunes Search API)
  app.get('/api/music/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 80);
      if (!q) {
        return res.json({ tracks: [] });
      }
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=10`;
      const response = await fetch(url, {
        headers: { 'User-Agent': 'DominoImperialClub/1.0' },
      });
      if (!response.ok) {
        return res.status(502).json({ error: 'Error al consultar el catálogo musical.' });
      }
      const data = (await response.json()) as {
        results?: Array<{
          trackId?: number;
          trackName?: string;
          artistName?: string;
          collectionName?: string;
          artworkUrl100?: string;
          previewUrl?: string;
          trackTimeMillis?: number;
        }>;
      };
      const tracks = (data.results || [])
        .filter((r) => r.previewUrl && r.trackName && r.artistName)
        .map((r) => ({
          id: String(r.trackId || Math.random()),
          title: r.trackName!,
          artist: r.artistName!,
          album: r.collectionName || '',
          artworkUrl: r.artworkUrl100 || '',
          previewUrl: r.previewUrl!,
          durationMs: r.trackTimeMillis || 30000,
        }));
      res.json({ tracks });
    } catch (error: any) {
      res.status(500).json({ error: 'No se pudo buscar música: ' + (error?.message || 'Error') });
    }
  });

  // Club Studio: Music generation using Lyria 3
  app.post('/api/ai/music', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(400).json({
          error: 'Se requiere una clave de API configurada en Settings > Secrets para generar música con Lyria.',
        });
      }
      const { prompt, tier } = req.body as { prompt?: string; tier?: 'clip' | 'pro' };
      const cleanPrompt = (prompt || 'Warm Caribbean acoustic lounge bolero and salsa percussion for a domino club table').slice(0, 400);
      const model = tier === 'pro' ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview';

      const response = await ai.models.generateContentStream({
        model,
        contents: cleanPrompt,
      });

      const audioChunks: Buffer[] = [];
      let lyrics = '';
      let mimeType = 'audio/mpeg';

      for await (const chunk of response) {
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!parts) continue;
        for (const part of parts) {
          if (part.inlineData?.data) {
            if (audioChunks.length === 0 && part.inlineData.mimeType) {
              mimeType = part.inlineData.mimeType;
            }
            audioChunks.push(Buffer.from(part.inlineData.data, 'base64'));
          }
          if (part.text) {
            lyrics += part.text;
          }
        }
      }

      if (audioChunks.length === 0) {
        return res.status(502).json({ error: 'No se recibió audio del modelo Lyria.' });
      }

      const audioBase64 = Buffer.concat(audioChunks).toString('base64');
      res.json({
        audioDataUrl: `data:${mimeType};base64,${audioBase64}`,
        lyrics,
        model,
      });
    } catch (error: any) {
      const msg = String(error?.message || error);
      if (msg.includes('PERMISSION_DENIED') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('403') || msg.includes('429')) {
        return res.status(402).json({
          error: 'Lyria requiere una clave de API con facturación activa en Settings > Secrets.',
        });
      }
      res.status(500).json({ error: 'No se pudo generar la pista musical: ' + msg });
    }
  });

  // Club Studio: Image creation & editing (Nano Banana 2.1 / Gemini 3 Pro Image with 1K/2K/4K)
  app.post('/api/ai/avatar', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(400).json({
          error: 'Se requiere una clave de API configurada en Settings > Secrets para generar avatares.',
        });
      }
      const { prompt, modelChoice, imageSize, base64Image, mimeType } = req.body as {
        prompt?: string;
        modelChoice?: 'nano-banana-2.1' | 'pro-image';
        imageSize?: '1K' | '2K' | '4K';
        base64Image?: string;
        mimeType?: string;
      };

      const cleanPrompt = (prompt || 'Luxury portrait avatar of a grandmaster domino player in a mahogany club, warm rim lighting').slice(0, 500);
      const model =
        modelChoice === 'pro-image' ? 'gemini-3-pro-image-preview' : 'gemini-nano-banana-2.1';
      const chosenSize = imageSize === '2K' || imageSize === '4K' ? imageSize : '1K';

      const parts: Array<Record<string, unknown>> = [];
      if (base64Image) {
        parts.push({
          inlineData: {
            data: base64Image.replace(/^data:[^;]+;base64,/, ''),
            mimeType: mimeType || 'image/png',
          },
        });
      }
      parts.push({ text: cleanPrompt });

      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          imageConfig: {
            aspectRatio: '1:1',
            imageSize: chosenSize,
          },
        },
      });

      let imageUrl = '';
      let note = '';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const outMime = part.inlineData.mimeType ?? 'image/png';
          imageUrl = `data:${outMime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          note += part.text;
        }
      }

      if (!imageUrl) {
        return res.status(502).json({ error: 'No se generó ninguna imagen.' });
      }
      res.json({ imageUrl, note, model, imageSize: chosenSize });
    } catch (error: any) {
      const msg = String(error?.message || error);
      if (msg.includes('PERMISSION_DENIED') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('403') || msg.includes('429')) {
        return res.status(402).json({
          error: 'Este generador de imágenes requiere una clave de API con facturación activa en Settings > Secrets.',
        });
      }
      res.status(500).json({ error: 'Error generando la imagen: ' + msg });
    }
  });

  // HTTP + WebSocket Server
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let boundRoomCode: string | null = null;
    let boundUid: string | null = null;

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());

        if (msg.type === 'create_or_quick_join') {
          let uid = String(msg.player?.uid || `guest_${Math.random().toString(36).slice(2, 8)}`);
          let displayName = String(msg.player?.displayName || 'Invitado').slice(0, 24);
          let avatarUrl = String(msg.player?.avatarUrl || '');
          let elo = Number(msg.player?.elo || 1000);
          let rankTier = String(msg.player?.rankTier || 'Bronce');
          let level = Number(msg.player?.level || 1);
          let activeSkin = String(msg.player?.activeSkin || 'ivory_classic');

          if (msg.idToken) {
            try {
              const decoded = await adminAuth.verifyIdToken(msg.idToken);
              uid = decoded.uid;
              const dbUser = await getUserByUid(uid);
              if (dbUser) {
                displayName = dbUser.displayName;
                avatarUrl = dbUser.avatarUrl;
                elo = dbUser.elo;
                rankTier = dbUser.rankTier;
                level = dbUser.level;
                activeSkin = dbUser.activeSkin;
              }
            } catch {
              // Keep client identity fallback if token check fails
            }
          }

          const mode: GameMode = ['casual', 'ranked', 'tournament', 'private'].includes(msg.mode)
            ? msg.mode
            : 'casual';
          const playerCount: 2 | 3 | 4 = msg.playerCount === 2 ? 2 : msg.playerCount === 3 ? 3 : 4;
          const teamMode = Boolean(msg.teamMode && playerCount === 4);
          const autoStart = Boolean(msg.autoStart);
          const requestedCode = msg.roomCode ? String(msg.roomCode).trim().toUpperCase() : '';

          let room: ServerRoom | undefined;

          if (requestedCode && rooms.has(requestedCode)) {
            room = rooms.get(requestedCode);
          } else if (msg.matchmaking && !requestedCode) {
            room = Array.from(rooms.values()).find(
              (r) =>
                r.mode === mode &&
                r.playerCount === playerCount &&
                r.teamMode === teamMode &&
                (!r.match || r.match.phase === 'waiting') &&
                r.seats.length < r.playerCount,
            );
          }

          if (!room) {
            const roomCode = requestedCode || generateRoomCode();
            const rawTarget = Number(msg.targetScore);
            const targetScore = [100, 200, 500].includes(rawTarget) ? rawTarget : 100;
            const anteCoins =
              targetScore === 500
                ? mode === 'ranked' || mode === 'tournament'
                  ? 400
                  : 250
                : targetScore === 200
                  ? mode === 'ranked' || mode === 'tournament'
                    ? 220
                    : 125
                  : mode === 'ranked' || mode === 'tournament'
                    ? 150
                    : 75;
            room = {
              roomCode,
              title: String(
                msg.title ||
                  (teamMode
                    ? 'Mesa en Parejas 2v2'
                    : playerCount === 3
                      ? 'Mesa de 3 Jugadores'
                      : `Mesa ${mode === 'ranked' ? 'Ranked' : mode === 'tournament' ? 'Torneo' : 'Clásica'}`),
              ),
              mode,
              playerCount,
              teamMode,
              targetScore,
              anteCoins,
              hostUid: uid,
              seats: [],
              turnMusicBySeat: {},
              match: null,
              recordedMatch: false,
              createdAt: Date.now(),
            };
            rooms.set(roomCode, room);
          }

          // Reconnect or seat player
          const existingSeat = room.seats.find((s) => s.uid === uid);
          if (existingSeat) {
            existingSeat.ws = ws;
            existingSeat.connected = true;
            existingSeat.displayName = displayName;
            existingSeat.avatarUrl = avatarUrl;
            existingSeat.activeSkin = activeSkin;
          } else if (room.seats.length < room.playerCount && (!room.match || room.match.phase === 'waiting')) {
            room.seats.push({
              seat: room.seats.length,
              uid,
              displayName,
              avatarUrl,
              isBot: false,
              connected: true,
              elo,
              rankTier,
              level,
              activeSkin,
              ws,
            });
          } else {
            ws.send(JSON.stringify({ type: 'error', message: 'La sala está llena o ya inició.' }));
            return;
          }

          boundRoomCode = room.roomCode;
          boundUid = uid;

          if (autoStart || room.seats.length === room.playerCount) {
            startMatchWithBots(room);
          } else {
            broadcastRoomState(room);
          }
          return;
        }

        if (!boundRoomCode || !boundUid) return;
        const room = rooms.get(boundRoomCode);
        if (!room) return;

        if (msg.type === 'start_with_bots') {
          if (room.hostUid === boundUid && !room.match) {
            startMatchWithBots(room);
          }
          return;
        }

        if (msg.type === 'emote') {
          const seat = room.seats.find((s) => s.uid === boundUid);
          if (seat) {
            broadcastToRoom(room, {
              type: 'emote',
              seat: seat.seat,
              displayName: seat.displayName,
              text: String(msg.text || '¡Buena jugada!').slice(0, 40),
            });
          }
          return;
        }

        // Per-Turn Music Assignment
        if (msg.type === 'set_turn_music') {
          const senderSeat = room.seats.find((s) => s.uid === boundUid);
          if (!senderSeat) return;
          const targetSeat = Number.isInteger(msg.seat)
            ? Math.max(0, Math.min(room.playerCount - 1, Number(msg.seat)))
            : senderSeat.seat;
          const tr = msg.track;
          if (!tr || typeof tr.previewUrl !== 'string' || !tr.previewUrl.startsWith('https://')) {
            return;
          }
          room.turnMusicBySeat[targetSeat] = {
            id: String(tr.id || ''),
            title: String(tr.title || 'Pista').slice(0, 80),
            artist: String(tr.artist || '').slice(0, 60),
            artworkUrl: String(tr.artworkUrl || '').slice(0, 300),
            previewUrl: tr.previewUrl.slice(0, 400),
            pickedBy: senderSeat.displayName,
            assignedAt: Date.now(),
          };
          broadcastRoomState(room);
          return;
        }

        if (msg.type === 'clear_turn_music') {
          const senderSeat = room.seats.find((s) => s.uid === boundUid);
          if (!senderSeat) return;
          const targetSeat = Number.isInteger(msg.seat) ? Number(msg.seat) : senderSeat.seat;
          delete room.turnMusicBySeat[targetSeat];
          broadcastRoomState(room);
          return;
        }

        // WebRTC Voice Chat Signaling
        if (msg.type === 'voice_join') {
          const seat = room.seats.find((s) => s.uid === boundUid);
          if (seat) {
            seat.voiceActive = true;
            seat.voiceMuted = false;
            broadcastRoomState(room);
            for (const other of room.seats) {
              if (other.uid !== boundUid && other.voiceActive && other.ws?.readyState === WebSocket.OPEN) {
                other.ws.send(JSON.stringify({ type: 'voice_peer_joined', uid: boundUid, displayName: seat.displayName }));
              }
            }
          }
          return;
        }

        if (msg.type === 'voice_leave') {
          const seat = room.seats.find((s) => s.uid === boundUid);
          if (seat) {
            seat.voiceActive = false;
            seat.voiceMuted = false;
            broadcastRoomState(room);
            broadcastToRoom(room, { type: 'voice_peer_left', uid: boundUid });
          }
          return;
        }

        if (msg.type === 'voice_mute') {
          const seat = room.seats.find((s) => s.uid === boundUid);
          if (seat) {
            seat.voiceMuted = Boolean(msg.muted);
            broadcastRoomState(room);
          }
          return;
        }

        if (msg.type === 'rtc_offer' || msg.type === 'rtc_answer' || msg.type === 'rtc_ice_candidate') {
          const target = room.seats.find((s) => s.uid === String(msg.targetUid || ''));
          if (target?.ws && target.ws.readyState === WebSocket.OPEN) {
            target.ws.send(
              JSON.stringify({
                type: msg.type,
                fromUid: boundUid,
                payload: msg.payload,
              }),
            );
          }
          return;
        }

        if (!room.match) return;
        const seatObj = room.match.players.find((p) => p.uid === boundUid);
        if (!seatObj) return;

        if (msg.type === 'play_tile') {
          const side: BoardSide = msg.side === 'left' ? 'left' : 'right';
          const res = playTileMove(room.match, seatObj.seat, String(msg.tileId), side);
          if (res.error) {
            ws.send(JSON.stringify({ type: 'error', message: res.error }));
            return;
          }
          room.match = res.state;
          if (res.playedTile) {
            broadcastToRoom(room, {
              type: 'tile_played',
              seat: seatObj.seat,
              tile: res.playedTile,
              capicua: res.state.lastRoundSummary?.capicua ?? false,
            });
          }
          broadcastRoomState(room);
          if (room.match.phase === 'match_end') {
            await finalizeMatchPersistence(room);
          } else {
            scheduleBotTurnIfNeeded(room);
          }
          return;
        }

        if (msg.type === 'draw_boneyard') {
          const res = drawFromBoneyardMove(room.match, seatObj.seat);
          if (res.error) {
            ws.send(JSON.stringify({ type: 'error', message: res.error }));
            return;
          }
          room.match = res.state;
          broadcastRoomState(room);
          return;
        }

        if (msg.type === 'pass_turn') {
          const res = passTurnMove(room.match, seatObj.seat);
          if (res.error) {
            ws.send(JSON.stringify({ type: 'error', message: res.error }));
            return;
          }
          room.match = res.state;
          broadcastToRoom(room, { type: 'player_passed', seat: seatObj.seat });
          broadcastRoomState(room);
          if (room.match.phase === 'match_end') {
            await finalizeMatchPersistence(room);
          } else {
            scheduleBotTurnIfNeeded(room);
          }
          return;
        }

        if (msg.type === 'next_round') {
          if (room.match.phase === 'round_end') {
            room.match = advanceToNextRound(room.match);
            broadcastRoomState(room);
            scheduleBotTurnIfNeeded(room);
          }
          return;
        }

        if (msg.type === 'rematch') {
          if (room.match.phase === 'match_end') {
            startMatchWithBots(room);
          }
        }
      } catch (error) {
        console.error('WebSocket message error:', error);
      }
    });

    ws.on('close', () => {
      if (!boundRoomCode || !boundUid) return;
      const room = rooms.get(boundRoomCode);
      if (!room) return;
      const seat = room.seats.find((s) => s.uid === boundUid);
      if (seat) {
        seat.connected = false;
        seat.voiceActive = false;
        seat.ws = undefined;
      }
      broadcastToRoom(room, { type: 'voice_peer_left', uid: boundUid });
      // Clean up empty rooms after inactivity
      const anyHumanConnected = room.seats.some((s) => !s.isBot && s.connected);
      if (!anyHumanConnected) {
        if (room.botTimer) clearTimeout(room.botTimer);
        setTimeout(() => {
          const r = rooms.get(boundRoomCode!);
          if (r && !r.seats.some((s) => !s.isBot && s.connected)) {
            if (r.botTimer) clearTimeout(r.botTimer);
            rooms.delete(boundRoomCode!);
          }
        }, 60000);
      } else {
        broadcastRoomState(room);
      }
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: rooms.size });
  });

  // Vite Dev Middleware or Production Static Files
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Dominó Imperial 3D server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});

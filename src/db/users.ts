import { desc, eq, sql } from 'drizzle-orm';
import { db, pool } from './index.ts';
import {
  appSettings,
  matchPlayers,
  matches,
  tournamentEntries,
  tournaments,
  users,
} from './schema.ts';

export const PRIMARY_ADMIN_EMAIL = 'basiliodarlin0@gmail.com';

export async function ensureDatabaseSchema(): Promise<void> {
  try {
    await pool.query(`SELECT 1 FROM users LIMIT 1;`);
    await pool.query(`SELECT 1 FROM app_settings LIMIT 1;`);
    return;
  } catch (err: any) {
    // 42P01 = undefined_table -> fresh database (e.g. Render PostgreSQL)
    if (err?.code !== '42P01') {
      throw err;
    }
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id serial PRIMARY KEY,
      uid text NOT NULL UNIQUE,
      email text NOT NULL,
      display_name text NOT NULL DEFAULT 'Jugador',
      avatar_url text NOT NULL DEFAULT '',
      coins integer NOT NULL DEFAULT 1500,
      xp integer NOT NULL DEFAULT 0,
      level integer NOT NULL DEFAULT 1,
      elo integer NOT NULL DEFAULT 1000,
      rank_tier text NOT NULL DEFAULT 'Bronce',
      wins integer NOT NULL DEFAULT 0,
      losses integer NOT NULL DEFAULT 0,
      streak integer NOT NULL DEFAULT 0,
      best_streak integer NOT NULL DEFAULT 0,
      tournaments_won integer NOT NULL DEFAULT 0,
      active_skin text NOT NULL DEFAULT 'ivory_classic',
      unlocked_skins jsonb NOT NULL DEFAULT '["ivory_classic"]'::jsonb,
      active_table_theme text NOT NULL DEFAULT 'emerald_mahogany',
      unlocked_themes jsonb NOT NULL DEFAULT '["emerald_mahogany"]'::jsonb,
      last_daily_claim text NOT NULL DEFAULT '',
      role text NOT NULL DEFAULT 'user',
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user';

    CREATE TABLE IF NOT EXISTS app_settings (
      key text PRIMARY KEY,
      value text NOT NULL,
      updated_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS matches (
      id serial PRIMARY KEY,
      room_code text NOT NULL,
      mode text NOT NULL,
      winner_uid text NOT NULL,
      winner_name text NOT NULL,
      pot_coins integer NOT NULL DEFAULT 0,
      elo_delta integer NOT NULL DEFAULT 0,
      rounds_played integer NOT NULL DEFAULT 1,
      summary jsonb NOT NULL,
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS match_players (
      id serial PRIMARY KEY,
      match_id integer NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_uid text NOT NULL,
      display_name text NOT NULL,
      seat integer NOT NULL,
      score integer NOT NULL DEFAULT 0,
      is_winner boolean NOT NULL DEFAULT false,
      is_bot boolean NOT NULL DEFAULT false
    );

    CREATE TABLE IF NOT EXISTS tournaments (
      id serial PRIMARY KEY,
      code text NOT NULL UNIQUE,
      name text NOT NULL,
      tier text NOT NULL DEFAULT 'Oro',
      entry_fee integer NOT NULL DEFAULT 250,
      prize_pool integer NOT NULL DEFAULT 1000,
      max_players integer NOT NULL DEFAULT 8,
      status text NOT NULL DEFAULT 'open',
      bracket jsonb NOT NULL,
      winner_uid text,
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS tournament_entries (
      id serial PRIMARY KEY,
      tournament_id integer NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_uid text NOT NULL,
      display_name text NOT NULL,
      seed integer NOT NULL DEFAULT 1,
      eliminated_round integer,
      joined_at timestamp NOT NULL DEFAULT now()
    );
  `);
}

export function getRankTierFromElo(elo: number): string {
  if (elo >= 2000) return 'Gran Maestro';
  if (elo >= 1700) return 'Diamante';
  if (elo >= 1450) return 'Platino';
  if (elo >= 1200) return 'Oro';
  if (elo >= 1050) return 'Plata';
  return 'Bronce';
}

export function getLevelFromXp(xp: number): number {
  return Math.max(1, Math.floor(Math.sqrt(xp / 100)) + 1);
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string,
  avatarUrl?: string,
) {
  try {
    const safeName = (displayName || email.split('@')[0] || 'Jugador').slice(0, 32);
    const isPrimaryAdmin = email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL;
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);

    if (existing.length > 0) {
      const updated = await db
        .update(users)
        .set({
          email,
          ...(isPrimaryAdmin ? { role: 'admin' } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, uid))
        .returning();
      return updated[0];
    }

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: safeName,
        avatarUrl: avatarUrl || '',
        coins: isPrimaryAdmin ? 50000 : 1500,
        xp: 0,
        level: 1,
        elo: 1000,
        rankTier: 'Bronce',
        role: isPrimaryAdmin ? 'admin' : 'user',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          ...(isPrimaryAdmin ? { role: 'admin' } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Error al sincronizar el perfil de jugador.', { cause: error });
  }
}

export async function getUserByUid(uid: string) {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getUserByUid:', error);
    throw new Error('Error al obtener el perfil de jugador.', { cause: error });
  }
}

export async function updateUserProfile(
  uid: string,
  data: { displayName?: string; avatarUrl?: string; activeSkin?: string; activeTableTheme?: string },
) {
  try {
    const current = await getUserByUid(uid);
    if (!current) return null;

    const patch: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (data.displayName && data.displayName.trim().length >= 2) {
      patch.displayName = data.displayName.trim().slice(0, 32);
    }
    if (typeof data.avatarUrl === 'string') {
      patch.avatarUrl = data.avatarUrl.slice(0, 500000);
    }
    if (data.activeSkin && current.unlockedSkins.includes(data.activeSkin)) {
      patch.activeSkin = data.activeSkin;
    }
    if (data.activeTableTheme && current.unlockedThemes.includes(data.activeTableTheme)) {
      patch.activeTableTheme = data.activeTableTheme;
    }

    const updated = await db
      .update(users)
      .set(patch)
      .where(eq(users.uid, uid))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateUserProfile:', error);
    throw new Error('Error al actualizar el perfil.', { cause: error });
  }
}

export async function claimDailyCoins(uid: string) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const current = await getUserByUid(uid);
    if (!current) return null;

    if (current.lastDailyClaim === today) {
      return { alreadyClaimed: true, user: current };
    }

    const bonus = 350 + current.level * 25;
    const updated = await db
      .update(users)
      .set({
        coins: current.coins + bonus,
        lastDailyClaim: today,
        updatedAt: new Date(),
      })
      .where(eq(users.uid, uid))
      .returning();

    return { alreadyClaimed: false, bonus, user: updated[0] };
  } catch (error) {
    console.error('Database query failed in claimDailyCoins:', error);
    throw new Error('Error al reclamar monedas diarias.', { cause: error });
  }
}

export async function purchaseCosmetic(
  uid: string,
  kind: 'skin' | 'theme',
  itemId: string,
  cost: number,
) {
  try {
    const current = await getUserByUid(uid);
    if (!current) throw new Error('Usuario no encontrado');

    const ownedList = kind === 'skin' ? current.unlockedSkins : current.unlockedThemes;
    if (ownedList.includes(itemId)) {
      return { user: current, alreadyOwned: true };
    }
    if (current.coins < cost) {
      throw new Error('Monedas insuficientes');
    }

    const nextOwned = [...ownedList, itemId];
    const updated = await db
      .update(users)
      .set(
        kind === 'skin'
          ? {
              coins: current.coins - cost,
              unlockedSkins: nextOwned,
              activeSkin: itemId,
              updatedAt: new Date(),
            }
          : {
              coins: current.coins - cost,
              unlockedThemes: nextOwned,
              activeTableTheme: itemId,
              updatedAt: new Date(),
            },
      )
      .where(eq(users.uid, uid))
      .returning();

    return { user: updated[0], alreadyOwned: false };
  } catch (error: any) {
    if (error?.message === 'Monedas insuficientes' || error?.message === 'Usuario no encontrado') {
      throw error;
    }
    console.error('Database query failed in purchaseCosmetic:', error);
    throw new Error('Error al procesar la compra.', { cause: error });
  }
}

export async function recordMatchResult(params: {
  roomCode: string;
  mode: string;
  winnerUid: string;
  winnerName: string;
  potCoins: number;
  eloDelta: number;
  roundsPlayed: number;
  winReason: string;
  players: Array<{
    uid: string;
    displayName: string;
    seat: number;
    score: number;
    isWinner: boolean;
    isBot: boolean;
    coinDelta: number;
    xpDelta: number;
    eloDelta: number;
  }>;
}) {
  try {
    const scoresMap: Record<string, number> = {};
    for (const p of params.players) {
      scoresMap[p.displayName] = p.score;
    }

    const [insertedMatch] = await db
      .insert(matches)
      .values({
        roomCode: params.roomCode,
        mode: params.mode,
        winnerUid: params.winnerUid,
        winnerName: params.winnerName,
        potCoins: params.potCoins,
        eloDelta: params.eloDelta,
        roundsPlayed: params.roundsPlayed,
        summary: {
          scores: scoresMap,
          winReason: params.winReason,
        },
      })
      .returning();

    if (params.players.length > 0) {
      await db.insert(matchPlayers).values(
        params.players.map((p) => ({
          matchId: insertedMatch.id,
          userUid: p.uid,
          displayName: p.displayName,
          seat: p.seat,
          score: p.score,
          isWinner: p.isWinner,
          isBot: p.isBot,
        })),
      );
    }

    for (const p of params.players) {
      if (p.isBot || p.uid.startsWith('guest_') || p.uid.startsWith('bot_')) continue;
      const existing = await getUserByUid(p.uid);
      if (!existing) continue;

      const nextCoins = Math.max(100, existing.coins + p.coinDelta);
      const nextXp = existing.xp + p.xpDelta;
      const nextLevel = getLevelFromXp(nextXp);
      const nextElo = Math.max(400, existing.elo + p.eloDelta);
      const nextRankTier = getRankTierFromElo(nextElo);
      const nextStreak = p.isWinner ? existing.streak + 1 : 0;
      const nextBestStreak = Math.max(existing.bestStreak, nextStreak);

      await db
        .update(users)
        .set({
          coins: nextCoins,
          xp: nextXp,
          level: nextLevel,
          elo: nextElo,
          rankTier: nextRankTier,
          wins: existing.wins + (p.isWinner ? 1 : 0),
          losses: existing.losses + (p.isWinner ? 0 : 1),
          streak: nextStreak,
          bestStreak: nextBestStreak,
          tournamentsWon:
            existing.tournamentsWon + (params.mode === 'tournament' && p.isWinner ? 1 : 0),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, p.uid));
    }

    return insertedMatch;
  } catch (error) {
    console.error('Database query failed in recordMatchResult:', error);
    throw new Error('Error al guardar el resultado de la partida.', { cause: error });
  }
}

export async function getLeaderboard(limit = 20) {
  try {
    return await db
      .select({
        uid: users.uid,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        elo: users.elo,
        rankTier: users.rankTier,
        level: users.level,
        wins: users.wins,
        losses: users.losses,
        coins: users.coins,
        bestStreak: users.bestStreak,
        tournamentsWon: users.tournamentsWon,
      })
      .from(users)
      .orderBy(desc(users.elo))
      .limit(limit);
  } catch (error) {
    console.error('Database query failed in getLeaderboard:', error);
    throw new Error('Error al cargar el ranking.', { cause: error });
  }
}

export async function getRecentMatchesForUser(uid: string, limit = 10) {
  try {
    const rows = await db
      .select({
        id: matches.id,
        roomCode: matches.roomCode,
        mode: matches.mode,
        winnerName: matches.winnerName,
        potCoins: matches.potCoins,
        eloDelta: matches.eloDelta,
        roundsPlayed: matches.roundsPlayed,
        summary: matches.summary,
        createdAt: matches.createdAt,
        isWinner: matchPlayers.isWinner,
        score: matchPlayers.score,
      })
      .from(matchPlayers)
      .innerJoin(matches, eq(matchPlayers.matchId, matches.id))
      .where(eq(matchPlayers.userUid, uid))
      .orderBy(desc(matches.createdAt))
      .limit(limit);
    return rows;
  } catch (error) {
    console.error('Database query failed in getRecentMatchesForUser:', error);
    throw new Error('Error al cargar el historial de partidas.', { cause: error });
  }
}

export async function ensureDefaultTournaments() {
  try {
    const existing = await db.select().from(tournaments).limit(3);
    if (existing.length > 0) return;

    const initialTournaments = [
      {
        code: 'COPA-CARIBE',
        name: 'Copa Caribe Clásica',
        tier: 'Oro',
        entryFee: 200,
        prizePool: 1600,
        maxPlayers: 8,
        status: 'open',
        bracket: {
          rounds: [
            {
              roundNumber: 1,
              matches: [
                { id: 'qf-1', p1: 'Maestro Habana', p2: 'Reina del Seis', winner: null },
                { id: 'qf-2', p1: 'Don Capicúa', p2: 'Sombra Real', winner: null },
                { id: 'qf-3', p1: 'Tranca Sur', p2: 'As de Marfil', winner: null },
                { id: 'qf-4', p1: 'Cupo Abierto', p2: 'Club Imperial', winner: null },
              ],
            },
            {
              roundNumber: 2,
              matches: [
                { id: 'sf-1', p1: null, p2: null, winner: null },
                { id: 'sf-2', p1: null, p2: null, winner: null },
              ],
            },
            {
              roundNumber: 3,
              matches: [{ id: 'final', p1: null, p2: null, winner: null }],
            },
          ],
        },
      },
      {
        code: 'MASTERS-DIAMANTE',
        name: 'Gran Torneo Diamante',
        tier: 'Diamante',
        entryFee: 500,
        prizePool: 4000,
        maxPlayers: 8,
        status: 'open',
        bracket: {
          rounds: [
            {
              roundNumber: 1,
              matches: [
                { id: 'qf-1', p1: 'Gran Maestro', p2: 'Duque Doble', winner: null },
                { id: 'qf-2', p1: 'Valkiria 6-6', p2: 'Conde Pozo', winner: null },
                { id: 'qf-3', p1: 'Oráculo Mesa', p2: 'Barón Tranca', winner: null },
                { id: 'qf-4', p1: 'Cupo Abierto', p2: 'Sultán Oro', winner: null },
              ],
            },
            {
              roundNumber: 2,
              matches: [
                { id: 'sf-1', p1: null, p2: null, winner: null },
                { id: 'sf-2', p1: null, p2: null, winner: null },
              ],
            },
            {
              roundNumber: 3,
              matches: [{ id: 'final', p1: null, p2: null, winner: null }],
            },
          ],
        },
      },
    ];

    for (const t of initialTournaments) {
      await db
        .insert(tournaments)
        .values(t)
        .onConflictDoNothing({ target: tournaments.code });
    }
  } catch (error) {
    console.error('Database query failed in ensureDefaultTournaments:', error);
  }
}

export async function listTournaments() {
  try {
    await ensureDefaultTournaments();
    const list = await db
      .select()
      .from(tournaments)
      .orderBy(desc(tournaments.createdAt));

    const entries = await db.select().from(tournamentEntries);
    return list.map((t) => ({
      ...t,
      entries: entries.filter((e) => e.tournamentId === t.id),
    }));
  } catch (error) {
    console.error('Database query failed in listTournaments:', error);
    throw new Error('Error al obtener torneos.', { cause: error });
  }
}

export async function joinTournament(
  tournamentId: number,
  uid: string,
  displayName: string,
) {
  try {
    const tRows = await db
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .limit(1);
    const tournament = tRows[0];
    if (!tournament) throw new Error('Torneo no encontrado');

    const user = await getUserByUid(uid);
    if (!user) throw new Error('Inicia sesión para inscribirte en torneos');

    const existingEntries = await db
      .select()
      .from(tournamentEntries)
      .where(eq(tournamentEntries.tournamentId, tournamentId));

    const alreadyJoined = existingEntries.some((e) => e.userUid === uid);
    if (alreadyJoined) {
      return { alreadyJoined: true, tournament };
    }

    if (user.coins < tournament.entryFee) {
      throw new Error('Monedas insuficientes para la inscripción');
    }

    await db
      .update(users)
      .set({
        coins: sql`${users.coins} - ${tournament.entryFee}`,
        updatedAt: new Date(),
      })
      .where(eq(users.uid, uid));

    await db.insert(tournamentEntries).values({
      tournamentId,
      userUid: uid,
      displayName,
      seed: existingEntries.length + 1,
    });

    // Place player into the open slot in round 1
    const updatedBracket = structuredClone(tournament.bracket);
    const qf4 = updatedBracket.rounds[0]?.matches.find((m) => m.p1 === 'Cupo Abierto');
    if (qf4) {
      qf4.p1 = displayName;
    }

    const [updatedTournament] = await db
      .update(tournaments)
      .set({
        bracket: updatedBracket,
        prizePool: tournament.prizePool + tournament.entryFee,
      })
      .where(eq(tournaments.id, tournamentId))
      .returning();

    return { alreadyJoined: false, tournament: updatedTournament };
  } catch (error: any) {
    if (
      error?.message === 'Torneo no encontrado' ||
      error?.message === 'Inicia sesión para inscribirte en torneos' ||
      error?.message === 'Monedas insuficientes para la inscripción'
    ) {
      throw error;
    }
    console.error('Database query failed in joinTournament:', error);
    throw new Error('Error al inscribirse al torneo.', { cause: error });
  }
}

export async function ensureInitialAdminUser() {
  try {
    const existingByEmail = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${PRIMARY_ADMIN_EMAIL}`)
      .limit(1);

    if (existingByEmail.length > 0) {
      if (existingByEmail[0].role !== 'admin') {
        const [promoted] = await db
          .update(users)
          .set({ role: 'admin', updatedAt: new Date() })
          .where(eq(users.uid, existingByEmail[0].uid))
          .returning();
        return promoted;
      }
      return existingByEmail[0];
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: 'admin_imperial',
        email: PRIMARY_ADMIN_EMAIL,
        displayName: 'Admin Imperial',
        avatarUrl: '',
        coins: 50000,
        xp: 1600,
        level: 5,
        elo: 1850,
        rankTier: 'Diamante',
        role: 'admin',
      })
      .onConflictDoNothing({ target: users.uid })
      .returning();

    if (created) return created;
    return await getUserByUid('admin_imperial');
  } catch (error) {
    console.error('Failed to ensure initial admin user:', error);
    return null;
  }
}

export async function getAppSetting(key: string): Promise<string | null> {
  try {
    const rows = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
    return rows[0]?.value ?? null;
  } catch (error) {
    console.error('Failed to read appSetting:', error);
    return null;
  }
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

export async function getAdminOverview() {
  const [userRows, countUsersRes, countMatchesRes, countTournamentsRes] = await Promise.all([
    db
      .select({
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        coins: users.coins,
        elo: users.elo,
        level: users.level,
        rankTier: users.rankTier,
        wins: users.wins,
        losses: users.losses,
        role: users.role,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.elo))
      .limit(50),
    db.select({ count: sql<number>`count(*)::int` }).from(users),
    db.select({ count: sql<number>`count(*)::int` }).from(matches),
    db.select({ count: sql<number>`count(*)::int` }).from(tournaments),
  ]);

  return {
    stats: {
      totalUsers: countUsersRes[0]?.count ?? userRows.length,
      totalMatches: countMatchesRes[0]?.count ?? 0,
      totalTournaments: countTournamentsRes[0]?.count ?? 0,
    },
    users: userRows,
  };
}

export async function adminUpdateUser(
  targetUid: string,
  patch: { coins?: number; elo?: number; role?: 'user' | 'admin' },
) {
  const existing = await getUserByUid(targetUid);
  if (!existing) return null;

  const updateSet: Partial<typeof users.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (typeof patch.coins === 'number' && Number.isFinite(patch.coins)) {
    updateSet.coins = Math.max(0, Math.min(10000000, Math.round(patch.coins)));
  }
  if (typeof patch.elo === 'number' && Number.isFinite(patch.elo)) {
    const nextElo = Math.max(400, Math.min(4000, Math.round(patch.elo)));
    updateSet.elo = nextElo;
    updateSet.rankTier = getRankTierFromElo(nextElo);
  }
  if (patch.role === 'user' || patch.role === 'admin') {
    updateSet.role = patch.role;
  }

  const [updated] = await db
    .update(users)
    .set(updateSet)
    .where(eq(users.uid, targetUid))
    .returning();
  return updated ?? null;
}

export async function adminCreateTournament(params: {
  name: string;
  tier: string;
  entryFee: number;
  prizePool: number;
}) {
  const code = `TOR-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const safeName = params.name.trim().slice(0, 60) || 'Torneo del Club';
  const safeTier = ['Bronce', 'Plata', 'Oro', 'Platino', 'Diamante'].includes(params.tier)
    ? params.tier
    : 'Oro';
  const entryFee = Math.max(0, Math.min(50000, Math.round(params.entryFee)));
  const prizePool = Math.max(entryFee, Math.min(500000, Math.round(params.prizePool)));

  const [created] = await db
    .insert(tournaments)
    .values({
      code,
      name: safeName,
      tier: safeTier,
      entryFee,
      prizePool,
      maxPlayers: 8,
      status: 'open',
      bracket: {
        rounds: [
          {
            roundNumber: 1,
            matches: [
              { id: 'qf-1', p1: 'Cupo Abierto', p2: 'Bot Maestro', winner: null },
              { id: 'qf-2', p1: 'Cupo Abierto', p2: 'Bot Reina', winner: null },
              { id: 'qf-3', p1: 'Cupo Abierto', p2: 'Bot Duque', winner: null },
              { id: 'qf-4', p1: 'Cupo Abierto', p2: 'Bot Imperial', winner: null },
            ],
          },
          {
            roundNumber: 2,
            matches: [
              { id: 'sf-1', p1: null, p2: null, winner: null },
              { id: 'sf-2', p1: null, p2: null, winner: null },
            ],
          },
          {
            roundNumber: 3,
            matches: [{ id: 'final', p1: null, p2: null, winner: null }],
          },
        ],
      },
    })
    .returning();
  return created;
}


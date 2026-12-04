import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Jugador'),
  avatarUrl: text('avatar_url').notNull().default(''),
  coins: integer('coins').notNull().default(1500),
  xp: integer('xp').notNull().default(0),
  level: integer('level').notNull().default(1),
  elo: integer('elo').notNull().default(1000),
  rankTier: text('rank_tier').notNull().default('Bronce'),
  wins: integer('wins').notNull().default(0),
  losses: integer('losses').notNull().default(0),
  streak: integer('streak').notNull().default(0),
  bestStreak: integer('best_streak').notNull().default(0),
  tournamentsWon: integer('tournaments_won').notNull().default(0),
  activeSkin: text('active_skin').notNull().default('ivory_classic'),
  unlockedSkins: jsonb('unlocked_skins').$type<string[]>().notNull().default(['ivory_classic']),
  activeTableTheme: text('active_table_theme').notNull().default('emerald_mahogany'),
  unlockedThemes: jsonb('unlocked_themes').$type<string[]>().notNull().default(['emerald_mahogany']),
  lastDailyClaim: text('last_daily_claim').notNull().default(''),
  role: text('role').notNull().default('user'), // 'user' | 'admin'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const matches = pgTable('matches', {
  id: serial('id').primaryKey(),
  roomCode: text('room_code').notNull(),
  mode: text('mode').notNull(), // 'casual' | 'ranked' | 'tournament' | 'private'
  winnerUid: text('winner_uid').notNull(),
  winnerName: text('winner_name').notNull(),
  potCoins: integer('pot_coins').notNull().default(0),
  eloDelta: integer('elo_delta').notNull().default(0),
  roundsPlayed: integer('rounds_played').notNull().default(1),
  summary: jsonb('summary').$type<{
    scores: Record<string, number>;
    winReason: string;
  }>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const matchPlayers = pgTable('match_players', {
  id: serial('id').primaryKey(),
  matchId: integer('match_id')
    .references(() => matches.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  displayName: text('display_name').notNull(),
  seat: integer('seat').notNull(),
  score: integer('score').notNull().default(0),
  isWinner: boolean('is_winner').notNull().default(false),
  isBot: boolean('is_bot').notNull().default(false),
});

export const tournaments = pgTable('tournaments', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  tier: text('tier').notNull().default('Oro'),
  entryFee: integer('entry_fee').notNull().default(250),
  prizePool: integer('prize_pool').notNull().default(1000),
  maxPlayers: integer('max_players').notNull().default(8),
  status: text('status').notNull().default('open'), // 'open' | 'active' | 'completed'
  bracket: jsonb('bracket').$type<{
    rounds: Array<{
      roundNumber: number;
      matches: Array<{
        id: string;
        p1: string | null;
        p2: string | null;
        winner: string | null;
        score1?: number;
        score2?: number;
      }>;
    }>;
  }>().notNull(),
  winnerUid: text('winner_uid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tournamentEntries = pgTable('tournament_entries', {
  id: serial('id').primaryKey(),
  tournamentId: integer('tournament_id')
    .references(() => tournaments.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  displayName: text('display_name').notNull(),
  seed: integer('seed').notNull().default(1),
  eliminatedRound: integer('eliminated_round'),
  joinedAt: timestamp('joined_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  matchAppearances: many(matchPlayers),
}));

export const matchesRelations = relations(matches, ({ many }) => ({
  players: many(matchPlayers),
}));

export const matchPlayersRelations = relations(matchPlayers, ({ one }) => ({
  match: one(matches, {
    fields: [matchPlayers.matchId],
    references: [matches.id],
  }),
}));

export const tournamentsRelations = relations(tournaments, ({ many }) => ({
  entries: many(tournamentEntries),
}));

export const tournamentEntriesRelations = relations(tournamentEntries, ({ one }) => ({
  tournament: one(tournaments, {
    fields: [tournamentEntries.tournamentId],
    references: [tournaments.id],
  }),
}));

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  Coins,
  Copy,
  Crown,
  Disc3,
  Mic,
  MicOff,
  Music,
  Pause,
  PhoneOff,
  Play,
  RotateCcw,
  Shield,
  Sparkles,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { auth, googleAuthProvider } from './lib/firebase';
import DominoTable2D from './components/DominoTable2D';
import DominoTileButton from './components/DominoTileButton';
import LobbyModals, { ActiveModalTab, UserProfile } from './components/LobbyModals';
import TurnMusicDrawer, { TurnMusicTrack } from './components/TurnMusicDrawer';
import { useVoiceChat } from './hooks/useVoiceChat';
import { MATCH_TARGET_SCORES } from './game/catalog';
import { soundEngine } from './audio/soundEngine';
import {
  BoardSide,
  computeLevelProgress,
  DominoMatchState,
  DominoTile,
  GameMode,
  getValidSides,
  hasAnyValidMove,
} from './game/dominoEngine';

type GameShellState = 'title' | 'playing' | 'paused' | 'gameover';

interface RoomSnapshot {
  roomCode: string;
  title: string;
  mode: GameMode;
  playerCount: 2 | 3 | 4;
  teamMode?: boolean;
  targetScore: number;
  anteCoins: number;
  hostUid: string;
  seats: Array<{
    seat: number;
    uid: string;
    displayName: string;
    avatarUrl: string;
    isBot: boolean;
    connected: boolean;
    elo: number;
    rankTier: string;
    level: number;
    activeSkin: string;
    voiceActive?: boolean;
    voiceMuted?: boolean;
  }>;
  turnMusicBySeat?: Record<number, TurnMusicTrack>;
  match: (DominoMatchState & { boneyardCount?: number }) | null;
}

const GUEST_STORAGE_KEY = 'domino_imperial_guest_v1';

const GUEST_SUFFIX = Math.floor(100 + Math.random() * 900);

const DEFAULT_GUEST: UserProfile = {
  uid: `guest_${Math.random().toString(36).slice(2, 8)}`,
  email: '',
  displayName: `Jugador ${GUEST_SUFFIX}`,
  avatarUrl: '',
  coins: 1500,
  xp: 120,
  level: 2,
  elo: 1000,
  rankTier: 'Bronce',
  wins: 0,
  losses: 0,
  streak: 0,
  bestStreak: 0,
  tournamentsWon: 0,
  activeSkin: 'ivory_classic',
  unlockedSkins: ['ivory_classic'],
  activeTableTheme: 'emerald_mahogany',
  unlockedThemes: ['emerald_mahogany'],
  lastDailyClaim: '',
};

function loadInitialGuest(): UserProfile {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return DEFAULT_GUEST;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_GUEST, ...parsed };
  } catch {
    return DEFAULT_GUEST;
  }
}

const QUICK_EMOTES = ['¡Dominó!', '¡Buena!', '¡Capicúa!', '¡Trancado!'];

export default function App() {
  const [shellState, setShellState] = useState<GameShellState>('title');
  const [user, setUser] = useState<UserProfile>(loadInitialGuest);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [quickMode, setQuickMode] = useState<GameMode>('casual');
  const [quickPlayers, setQuickPlayers] = useState<2 | 3 | 4>(4);
  const [quickTeamMode, setQuickTeamMode] = useState<boolean>(false);
  const [quickTargetScore, setQuickTargetScore] = useState<number>(100);
  const [modalTab, setModalTab] = useState<ActiveModalTab>(null);
  const [musicDrawerOpen, setMusicDrawerOpen] = useState(false);
  const [nowPlayingMusic, setNowPlayingMusic] = useState<{
    track: TurnMusicTrack | null;
    isPlaying: boolean;
  }>({ track: null, isPlaying: false });

  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [hoveredTileId, setHoveredTileId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const [emoteBanner, setEmoteBanner] = useState<{ name: string; text: string } | null>(null);
  const [matchRewardSummary, setMatchRewardSummary] = useState<{
    coinDelta: number;
    xpDelta: number;
    eloDelta: number;
  } | null>(null);
  const [musicPlayer, setMusicPlayer] = useState<{ url: string; title: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const userRef = useRef(user);
  userRef.current = user;
  const idTokenRef = useRef(idToken);
  idTokenRef.current = idToken;

  const voice = useVoiceChat({
    wsRef,
    myUid: user.uid,
    seats: room?.seats || [],
  });
  const handleVoiceSignalRef = useRef(voice.handleSignalMessage);
  handleVoiceSignalRef.current = voice.handleSignalMessage;

  useEffect(() => {
    if (!isAuthenticated) {
      try {
        localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(user));
      } catch {
        // ignore storage quota errors
      }
    }
  }, [user, isAuthenticated]);

  // Sync document.body.dataset.state
  useEffect(() => {
    document.body.dataset.state = shellState;
  }, [shellState]);

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    setTimeout(() => {
      setToastText((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  // Firebase Auth listener -> sync with Cloud SQL PostgreSQL
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setIsAuthenticated(false);
        setIdToken(null);
        return;
      }
      try {
        const token = await fbUser.getIdToken();
        setIsAuthenticated(true);
        setIdToken(token);
        const res = await fetch('/api/auth/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ displayName: fbUser.displayName }),
        });
        const data = await res.json();
        if (res.ok && data.user) {
          setUser(data.user);
        }
      } catch (err) {
        console.error('Auth sync error:', err);
      }
    });
    return () => unsub();
  }, []);

  const handleSignInGoogle = async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
      showToast('Sesión iniciada con Google');
    } catch (err: any) {
      showToast(err?.message || 'No se pudo iniciar sesión');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setUser(DEFAULT_GUEST);
    setIsAuthenticated(false);
    setIdToken(null);
    showToast('Sesión cerrada');
  };

  // Connect & send to WebSocket multiplayer server
  const connectAndJoinRoom = useCallback(
    (opts: {
      mode: GameMode;
      playerCount: 2 | 3 | 4;
      teamMode?: boolean;
      roomCode?: string;
      autoStart: boolean;
      matchmaking?: boolean;
      title?: string;
      targetScore?: number;
    }) => {
      if (wsRef.current) {
        wsRef.current.close();
      }
      setMatchRewardSummary(null);
      setSelectedTileId(null);

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'create_or_quick_join',
            mode: opts.mode,
            playerCount: opts.playerCount,
            teamMode: opts.teamMode,
            roomCode: opts.roomCode,
            autoStart: opts.autoStart,
            matchmaking: opts.matchmaking,
            title: opts.title,
            targetScore: opts.targetScore,
            idToken: idTokenRef.current,
            player: {
              uid: userRef.current.uid,
              displayName: userRef.current.displayName,
              avatarUrl: userRef.current.avatarUrl,
              elo: userRef.current.elo,
              rankTier: userRef.current.rankTier,
              level: userRef.current.level,
              activeSkin: userRef.current.activeSkin,
            },
          }),
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'room_state') {
            const incomingRoom: RoomSnapshot = msg.room;
            setRoom(incomingRoom);
            if (incomingRoom.match) {
              if (incomingRoom.match.phase === 'match_end') {
                setShellState('gameover');
                const mySeat = incomingRoom.match.players.findIndex(
                  (p) => p.uid === userRef.current.uid,
                );
                const resolvedSeat = mySeat >= 0 ? mySeat : 0;
                const won =
                  incomingRoom.match.teamMode && incomingRoom.match.winnerTeam !== null
                    ? incomingRoom.match.winnerTeam === (resolvedSeat % 2)
                    : incomingRoom.match.winnerSeat === resolvedSeat;
                if (won) {
                  soundEngine.playVictoryFanfare();
                } else {
                  soundEngine.playDefeatSting();
                }
              } else {
                setShellState((prev) => (prev === 'paused' ? 'paused' : 'playing'));
              }
            } else {
              setShellState('playing');
            }
          } else if (msg.type === 'tile_played') {
            soundEngine.playTileClack(Boolean(msg.tile?.isDouble), Boolean(msg.capicua));
          } else if (msg.type === 'player_passed') {
            soundEngine.playKnock();
          } else if (msg.type === 'emote') {
            setEmoteBanner({ name: msg.displayName, text: msg.text });
            setTimeout(() => setEmoteBanner(null), 2200);
          } else if (msg.type === 'match_rewards') {
            const myReward = (msg.rewards || []).find((r: any) => r.uid === userRef.current.uid);
            if (myReward) {
              setMatchRewardSummary(myReward);
              setUser((prev) => {
                const nextXp = prev.xp + myReward.xpDelta;
                const lvl = computeLevelProgress(nextXp).level;
                const nextElo = Math.max(400, prev.elo + myReward.eloDelta);
                return {
                  ...prev,
                  coins: Math.max(100, prev.coins + myReward.coinDelta),
                  xp: nextXp,
                  level: lvl,
                  elo: nextElo,
                  wins: prev.wins + (myReward.coinDelta > 0 ? 1 : 0),
                  losses: prev.losses + (myReward.coinDelta <= 0 ? 1 : 0),
                };
              });
              if (myReward.coinDelta > 0) soundEngine.playCoinChime();
            }
          } else if (
            msg.type === 'voice_peer_joined' ||
            msg.type === 'voice_peer_left' ||
            msg.type === 'rtc_offer' ||
            msg.type === 'rtc_answer' ||
            msg.type === 'rtc_ice_candidate'
          ) {
            handleVoiceSignalRef.current(msg);
          } else if (msg.type === 'error') {
            showToast(msg.message);
          }
        } catch {
          // ignore parse error
        }
      };
    },
    [showToast],
  );

  const handleStartQuickMatch = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setModalTab(null);
    setShellState('playing');
    connectAndJoinRoom({
      mode: quickMode,
      playerCount: quickPlayers,
      teamMode: quickPlayers === 4 ? quickTeamMode : false,
      autoStart: true,
      targetScore: quickTargetScore,
    });
  }, [connectAndJoinRoom, quickMode, quickPlayers, quickTeamMode, quickTargetScore]);

  const handleCreateFriendsRoom = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setModalTab(null);
    setShellState('playing');
    connectAndJoinRoom({
      mode: quickMode,
      playerCount: quickPlayers,
      teamMode: quickPlayers === 4 ? quickTeamMode : false,
      autoStart: false,
      title:
        quickPlayers === 4 && quickTeamMode
          ? 'Parejas 2v2 con Amigos'
          : quickPlayers === 3
            ? 'Mesa 3J con Amigos'
            : 'Mesa con Amigos',
      targetScore: quickTargetScore,
    });
  }, [connectAndJoinRoom, quickMode, quickPlayers, quickTeamMode, quickTargetScore]);

  const handleCopyInviteLink = useCallback(
    async (roomCode: string) => {
      const url = `${window.location.origin}/?room=${encodeURIComponent(roomCode)}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast(`Enlace copiado: ${roomCode}`);
      } catch {
        showToast(`Código de sala: ${roomCode}`);
      }
    },
    [showToast],
  );

  // ?room=DOM-XXXX auto-join & ?autostart=1 support
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const joinRoomCode = params.get('room')?.trim().toUpperCase();
    if (joinRoomCode) {
      setShellState('playing');
      connectAndJoinRoom({
        mode: 'casual',
        playerCount: 4,
        roomCode: joinRoomCode,
        autoStart: false,
      });
    } else if (params.get('autostart') === '1') {
      handleStartQuickMatch();
    }
    return () => {
      wsRef.current?.close();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard shortcuts: Enter/Space to start on Title; Esc/P pause; M mute; R reset camera
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (shellState === 'title' && !modalTab && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        handleStartQuickMatch();
        return;
      }
      if ((shellState === 'playing' || shellState === 'paused') && (e.key === 'Escape' || e.key.toLowerCase() === 'p')) {
        e.preventDefault();
        setShellState((s) => (s === 'playing' ? 'paused' : 'playing'));
        return;
      }
      if (e.key.toLowerCase() === 'm') {
        setMuted((prev) => {
          const next = !prev;
          soundEngine.setMuted(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shellState, modalTab, handleStartQuickMatch]);

  const match = room?.match ?? null;
  const mySeatIndex = useMemo(() => {
    if (!match) return 0;
    const idx = match.players.findIndex((p) => p.uid === user.uid);
    return idx >= 0 ? idx : 0;
  }, [match, user.uid]);

  const myPlayer = match?.players[mySeatIndex] ?? null;
  const isMyTurn = Boolean(match && match.phase === 'playing' && match.currentTurnSeat === mySeatIndex);
  const boneyardCount = match?.boneyardCount ?? match?.boneyard.length ?? 0;

  const selectedTile = useMemo<DominoTile | null>(() => {
    if (!selectedTileId || !myPlayer) return null;
    return myPlayer.hand.find((t) => t.id === selectedTileId) ?? null;
  }, [selectedTileId, myPlayer]);

  const selectedTileSides = useMemo<BoardSide[]>(() => {
    if (!selectedTile || !match || !isMyTurn) return [];
    return getValidSides(selectedTile, match.leftEnd, match.rightEnd, match.board.length);
  }, [selectedTile, match, isMyTurn]);

  const hoveredTile = useMemo<DominoTile | null>(() => {
    if (!hoveredTileId || !myPlayer) return null;
    return myPlayer.hand.find((t) => t.id === hoveredTileId) ?? null;
  }, [hoveredTileId, myPlayer]);

  const previewTile = selectedTile ?? hoveredTile;

  const canPlayAny = useMemo(() => {
    if (!myPlayer || !match || !isMyTurn) return false;
    return hasAnyValidMove(myPlayer.hand, match.leftEnd, match.rightEnd, match.board.length);
  }, [myPlayer, match, isMyTurn]);

  const sendMove = (tileId: string, side: BoardSide) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'play_tile', tileId, side }));
    setSelectedTileId(null);
    setHoveredTileId(null);
  };

  const handleHandTileClick = (tile: DominoTile) => {
    if (!match || !isMyTurn) return;
    const sides = getValidSides(tile, match.leftEnd, match.rightEnd, match.board.length);
    if (sides.length === 0) return;

    // Auto-place immediately if only 1 valid side or both ends have the exact same pip
    if (sides.length === 1 || match.leftEnd === match.rightEnd || match.board.length === 0) {
      sendMove(tile.id, sides[0]);
      return;
    }

    // Both ends have different matching values -> toggle selection so user picks Left or Right
    setSelectedTileId((prev) => (prev === tile.id ? null : tile.id));
  };

  const handleDrawBoneyard = () => {
    if (!wsRef.current || !isMyTurn) return;
    soundEngine.playDraw();
    wsRef.current.send(JSON.stringify({ type: 'draw_boneyard' }));
  };

  const handlePassTurn = () => {
    if (!wsRef.current || !isMyTurn) return;
    soundEngine.playKnock();
    wsRef.current.send(JSON.stringify({ type: 'pass_turn' }));
  };

  const handleNextRound = () => {
    wsRef.current?.send(JSON.stringify({ type: 'next_round' }));
  };

  const handleRematch = () => {
    setMatchRewardSummary(null);
    setShellState('playing');
    wsRef.current?.send(JSON.stringify({ type: 'rematch' }));
  };

  const handleReturnToTitle = () => {
    voice.leaveVoice();
    setMusicDrawerOpen(false);
    setNowPlayingMusic({ track: null, isPlaying: false });
    wsRef.current?.close();
    wsRef.current = null;
    setRoom(null);
    setSelectedTileId(null);
    setMatchRewardSummary(null);
    setShellState('title');
  };

  // Opponents relative to mySeatIndex (ordered Left, Top, Right)
  const opponents = useMemo(() => {
    if (!match) return [];
    const list = [];
    for (let offset = 1; offset < match.players.length; offset++) {
      const seatIdx = (mySeatIndex + offset) % match.players.length;
      list.push(match.players[seatIdx]);
    }
    return list;
  }, [match, mySeatIndex]);

  const toggleMute = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    const next = !muted;
    setMuted(next);
    soundEngine.setMuted(next);
  };

  return (
    <div className="relative w-full h-full overflow-hidden">
      {/* 2D Overhead Dominoes Table (Zero-Gap Board & Live Tile Preview) */}
      <DominoTable2D
        gameState={shellState}
        match={match}
        activeSkin={user.activeSkin}
        activeTableTheme={user.activeTableTheme}
        previewTile={previewTile}
        isPreviewSelected={Boolean(selectedTile)}
        isMyTurn={isMyTurn}
        mySeatIndex={mySeatIndex}
        canDrawFromBoneyard={isMyTurn && !canPlayAny && boneyardCount > 0}
        onSelectEnd={(side) => {
          if (selectedTile) {
            sendMove(selectedTile.id, side);
          }
        }}
        onDrawBoneyard={handleDrawBoneyard}
      />

      {/* ===================================================================== */}
      {/* SCREEN 1: REALISTIC ADAPTIVE CLUB LOBBY (PHONE / TABLET / PC)         */}
      {/* ===================================================================== */}
      {shellState === 'title' && (
        <div className="fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-7 md:p-10 pointer-events-none overflow-y-auto salon-scroll">
          {/* Top Realistic VIP Club Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setModalTab('profile')}
              className="pointer-events-auto flex items-center gap-3 px-3 py-1.5 sm:px-4 sm:py-2 rounded-2xl bg-[#0b1411]/92 border border-[#d4af37]/35 hover:border-[#f4d06f] transition-colors cursor-pointer shadow-lg"
            >
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.displayName}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover border-2 border-[#d4af37]"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-[#152620] border-2 border-[#d4af37] flex items-center justify-center text-xs font-display font-bold text-[#f4d06f]">
                  {user.displayName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="text-left">
                <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <span>{user.displayName}</span>
                  <span className="text-[11px] font-medium text-emerald-300">· {user.rankTier}</span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-[#c7c0b3] font-mono-num">
                  <span className="flex items-center gap-1 text-[#f4d06f] font-bold" data-testid="user-coins">
                    <Coins className="w-3 h-3" />
                    {user.coins.toLocaleString('es-ES')}
                  </span>
                  <span>·</span>
                  <span>Nv.{user.level}</span>
                  <span className="hidden sm:inline">· {user.elo} ELO</span>
                </div>
              </div>
            </button>

            <div className="pointer-events-auto flex items-center gap-2">
              {musicPlayer && (
                <audio
                  controls
                  src={musicPlayer.url}
                  className="hidden sm:block h-8 w-44 rounded-lg"
                  title={musicPlayer.title}
                />
              )}
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Activar sonido' : 'Silenciar sonido'}
                className="p-2.5 rounded-xl bg-[#0b1411]/92 border border-white/15 text-[#e6dfd3] hover:border-[#d4af37] cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                data-testid="open-admin-btn"
                onClick={() => setModalTab('admin')}
                className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                  user.role === 'admin' || adminToken
                    ? 'bg-[#d4af37]/20 border-[#f4d06f]/60 text-[#f4d06f]'
                    : 'bg-[#0b1411]/92 border-white/15 text-[#d5cec2] hover:border-[#d4af37]'
                }`}
              >
                <Shield className="w-4 h-4" />
                <span className="hidden sm:inline">Admin</span>
              </button>
              <button
                type="button"
                onClick={() => setModalTab('profile')}
                className="flex items-center gap-2 px-3 sm:px-3.5 py-2 rounded-xl bg-[#0b1411]/92 border border-[#d4af37]/30 hover:border-[#f4d06f] text-xs font-semibold text-[#f5efe6] cursor-pointer"
              >
                <User className="w-4 h-4 text-[#f4d06f]" />
                <span>{isAuthenticated ? 'Mi Cuenta' : 'Perfil y Foto'}</span>
              </button>
            </div>
          </div>

          {/* Main Salon Lobby Content (Left on PC, Centered on Phone & Tablet) */}
          <div className="w-full max-w-xl mx-auto lg:mx-0 space-y-4 sm:space-y-5 pointer-events-auto my-auto py-4">
            <div className="flex items-center gap-3.5 sm:gap-4">
              <img
                src="/src/assets/images/domino_club_crest_1796370590905.jpg"
                alt="Emblema Dominó Imperial"
                referrerPolicy="no-referrer"
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover border-2 border-[#d4af37]/60 shadow-xl shrink-0"
              />
              <svg viewBox="0 0 380 86" className="w-64 sm:w-80 h-auto" aria-label="Dominó Imperial">
                <text
                  x="0"
                  y="44"
                  fill="#f5efe6"
                  fontFamily="Fraunces, Georgia, serif"
                  fontSize="40"
                  fontWeight="700"
                  letterSpacing="-0.5"
                >
                  Dominó Imperial
                </text>
                <line x1="0" y1="58" x2="110" y2="58" stroke="#d4af37" strokeWidth="2.5" />
                <text
                  x="122"
                  y="63"
                  fill="#f4d06f"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  fontSize="13"
                  fontWeight="600"
                  letterSpacing="2.4"
                >
                  SALÓN CLUB MULTIJUGADOR
                </text>
              </svg>
            </div>

            {/* Realistic Salon Match Configurator */}
            <div className="p-4 sm:p-5 rounded-2xl bg-[#0c1613]/94 border border-[#d4af37]/30 shadow-2xl space-y-3.5">
              <div className="flex items-center justify-between text-xs text-[#b8b0a2] border-b border-white/10 pb-2.5">
                <span className="font-semibold text-[#f4d06f] tracking-wide uppercase">Configurar Mesa</span>
                <span className="font-mono-num">
                  Pozo en juego:{' '}
                  <strong className="text-[#f4d06f]">
                    {(quickTargetScore === 500
                      ? quickMode === 'ranked'
                        ? 400
                        : 250
                      : quickTargetScore === 200
                        ? quickMode === 'ranked'
                          ? 220
                          : 125
                        : quickMode === 'ranked'
                          ? 150
                          : 75) * quickPlayers}{' '}
                    monedas
                  </strong>
                </span>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#070e0c] border border-white/8">
                  {(['casual', 'ranked'] as GameMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setQuickMode(m)}
                      className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        quickMode === m
                          ? 'bg-[#d4af37] text-[#111513] shadow'
                          : 'text-[#c7c0b3] hover:text-white'
                      }`}
                    >
                      {m === 'casual' ? 'Clásico' : 'Ranked ELO'}
                    </button>
                  ))}
                </div>

                {/* Format Selector: Parejas 2v2, 3 Jugadores, 4 Jugadores, 1v1 Pozo */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    data-testid="format-2v2"
                    onClick={() => {
                      setQuickPlayers(4);
                      setQuickTeamMode(true);
                    }}
                    className={`py-2 px-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      quickPlayers === 4 && quickTeamMode
                        ? 'bg-emerald-700/40 border-emerald-400 text-emerald-200'
                        : 'bg-[#070e0c] border-white/10 text-[#b8b0a2] hover:text-white'
                    }`}
                  >
                    Parejas 2v2
                  </button>
                  <button
                    type="button"
                    data-testid="format-3p"
                    onClick={() => {
                      setQuickPlayers(3);
                      setQuickTeamMode(false);
                    }}
                    className={`py-2 px-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      quickPlayers === 3
                        ? 'bg-white/15 border-[#d4af37] text-white'
                        : 'bg-[#070e0c] border-white/10 text-[#b8b0a2] hover:text-white'
                    }`}
                  >
                    3 Jugadores
                  </button>
                  <button
                    type="button"
                    data-testid="format-4p"
                    onClick={() => {
                      setQuickPlayers(4);
                      setQuickTeamMode(false);
                    }}
                    className={`py-2 px-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      quickPlayers === 4 && !quickTeamMode
                        ? 'bg-white/15 border-[#d4af37] text-white'
                        : 'bg-[#070e0c] border-white/10 text-[#b8b0a2] hover:text-white'
                    }`}
                  >
                    4 Jugadores
                  </button>
                  <button
                    type="button"
                    data-testid="format-2p"
                    onClick={() => {
                      setQuickPlayers(2);
                      setQuickTeamMode(false);
                    }}
                    className={`py-2 px-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      quickPlayers === 2
                        ? 'bg-white/15 border-[#d4af37] text-white'
                        : 'bg-[#070e0c] border-white/10 text-[#b8b0a2] hover:text-white'
                    }`}
                  >
                    1v1 Pozo
                  </button>
                </div>
              </div>

              {/* Target Score Selector: 100, 200, 500 */}
              <div className="space-y-1.5">
                <div className="text-[11px] text-[#b8b0a2] font-medium">Meta de Puntos de la Partida</div>
                <div className="grid grid-cols-3 gap-2">
                  {MATCH_TARGET_SCORES.map((pts) => (
                    <button
                      key={pts}
                      type="button"
                      data-testid={`target-score-${pts}`}
                      onClick={() => setQuickTargetScore(pts)}
                      className={`py-2 rounded-xl border text-xs font-mono-num font-bold transition-colors cursor-pointer ${
                        quickTargetScore === pts
                          ? 'bg-[#d4af37]/20 border-[#f4d06f] text-[#f4d06f]'
                          : 'bg-[#070e0c] border-white/10 text-[#b8b0a2] hover:text-white'
                      }`}
                    >
                      {pts} pts
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  data-start="true"
                  onClick={handleStartQuickMatch}
                  className="flex-1 py-3.5 px-5 rounded-xl bg-[#d4af37] hover:bg-[#e5c24f] text-[#111513] font-bold text-sm sm:text-base tracking-tight transition-transform active:scale-[0.99] cursor-pointer flex items-center justify-center gap-2 shadow-xl"
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>
                    {quickPlayers === 4 && quickTeamMode
                      ? `Jugar 2v2 (${quickTargetScore} pts)`
                      : quickPlayers === 3
                        ? `Jugar 3J (${quickTargetScore} pts)`
                        : `Jugar Mesa de ${quickTargetScore} pts`}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="create-friends-room-btn"
                  onClick={handleCreateFriendsRoom}
                  className="py-3.5 px-4 rounded-xl bg-emerald-800/80 hover:bg-emerald-700 border border-emerald-400/40 text-emerald-100 font-semibold text-xs sm:text-sm cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Users className="w-4 h-4" />
                  <span>Sala con Amigos</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModalTab('rooms')}
                  className="py-2.5 px-2.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/8 text-xs font-medium text-[#e6dfd3] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5 text-[#f4d06f]" />
                  <span>Salas Online</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModalTab('ranked')}
                  className="py-2.5 px-2.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/8 text-xs font-medium text-[#e6dfd3] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trophy className="w-3.5 h-3.5 text-[#f4d06f]" />
                  <span>Torneos</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModalTab('profile')}
                  className="py-2.5 px-2.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/8 text-xs font-medium text-[#e6dfd3] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Crown className="w-3.5 h-3.5 text-[#f4d06f]" />
                  <span>Tienda</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModalTab('studio')}
                  className="py-2.5 px-2.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/8 text-xs font-medium text-[#e6dfd3] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Music className="w-3.5 h-3.5 text-[#f4d06f]" />
                  <span>Estudio</span>
                </button>
              </div>
            </div>
          </div>

          {/* Flat control hint line */}
          <div className="self-center lg:self-start px-3.5 py-1.5 rounded-lg bg-[#0b1311]/90 border border-white/10 text-[11px] sm:text-xs text-[#d5cec2] tracking-wide text-center">
            Partidas de 100, 200 y 500 pts · Chat de voz y música por turno en vivo · Esc pausa
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SCREEN 2: ADAPTIVE PLAYING HUD (PHONE / TABLET / PC)                  */}
      {/* ===================================================================== */}
      {(shellState === 'playing' || shellState === 'paused') && room && (
        <div className="fixed inset-0 z-20 flex flex-col justify-between p-2.5 sm:p-4 pointer-events-none">
          {/* Top Perimeter HUD Bar + Voice & Turn Music Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="pointer-events-auto flex flex-wrap items-center gap-2 sm:gap-3 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-[#0d1815]/92 border border-[#d4af37]/30 text-[11px] sm:text-xs">
              <span className="font-mono-num font-bold text-[#f4d06f]">{room.roomCode}</span>
              <span className="text-white/25">·</span>
              <span className="text-[#e6dfd3] font-medium tabular-nums">
                {match
                  ? `${match.teamMode ? '2v2 · ' : match.players.length === 3 ? '3J · ' : ''}R${match.roundNumber} · Meta ${match.targetScore}`
                  : room.teamMode
                    ? 'Parejas 2v2 · Esperando'
                    : `${room.playerCount}J · Esperando`}
              </span>
              {match && (
                <>
                  {match.teamMode && (
                    <>
                      <span className="text-white/25">·</span>
                      <span className="font-mono-num font-bold text-emerald-300" data-testid="team-scoreboard">
                        Pareja 1: {match.teamScores[0]} · Pareja 2: {match.teamScores[1]}
                      </span>
                    </>
                  )}
                  <span className="text-white/25">·</span>
                  <span className="text-[#f4d06f] font-mono-num font-semibold">
                    Pozo {match.potCoins}
                  </span>
                  {match.leftEnd !== null && match.rightEnd !== null && (
                    <>
                      <span className="text-white/25">·</span>
                      <span className="font-mono-num text-emerald-300 font-bold" data-testid="board-ends">
                        [{match.leftEnd}] — [{match.rightEnd}]
                      </span>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="pointer-events-auto flex items-center gap-1.5">
              {/* Voice Chat Controls */}
              {!voice.inVoice ? (
                <button
                  type="button"
                  data-testid="voice-join-btn"
                  onClick={() => {
                    voice.joinVoice();
                  }}
                  title="Unirse al chat de voz"
                  className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#0d1815]/92 border border-white/15 text-xs font-medium text-[#e6dfd3] hover:border-[#d4af37] cursor-pointer"
                >
                  <MicOff className="w-3.5 h-3.5 text-[#f4d06f]" />
                  <span className="hidden sm:inline">Voz</span>
                </button>
              ) : (
                <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-[#0d1815]/95 border border-emerald-400/50">
                  <button
                    type="button"
                    data-testid="voice-mute-btn"
                    onClick={voice.toggleMicMute}
                    aria-label={voice.micMuted ? 'Activar micrófono' : 'Silenciar micrófono'}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      voice.micMuted
                        ? 'bg-red-900/60 text-red-200'
                        : voice.isSpeaking
                          ? 'bg-emerald-500 text-[#0c1512]'
                          : 'bg-emerald-800/60 text-emerald-200'
                    }`}
                  >
                    {voice.micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={voice.leaveVoice}
                    aria-label="Salir del chat de voz"
                    className="p-1.5 rounded-md bg-white/10 hover:bg-red-900/70 text-[#e6dfd3] cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Per-Turn Music Search Button */}
              {match && (
                <button
                  type="button"
                  data-testid="turn-music-btn"
                  onClick={() => setMusicDrawerOpen(true)}
                  className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#0d1815]/92 border border-[#d4af37]/35 text-xs font-medium text-[#f5efe6] hover:border-[#f4d06f] cursor-pointer max-w-[150px] sm:max-w-[200px]"
                >
                  <Disc3
                    className={`w-3.5 h-3.5 text-[#f4d06f] shrink-0 ${
                      nowPlayingMusic.isPlaying || room.turnMusicBySeat?.[match.currentTurnSeat]
                        ? 'animate-spin'
                        : ''
                    }`}
                  />
                  <span className="truncate">
                    {nowPlayingMusic.track?.title ||
                      room.turnMusicBySeat?.[match.currentTurnSeat]?.title ||
                      'Música Turno'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleMute}
                tabIndex={-1}
                aria-label={muted ? 'Activar sonido [M]' : 'Silenciar [M]'}
                className="p-2 rounded-lg bg-[#0d1815]/92 border border-white/15 text-[#e6dfd3] hover:border-[#d4af37] cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setShellState((s) => (s === 'playing' ? 'paused' : 'playing'));
                }}
                tabIndex={-1}
                aria-label="Pausa [P]"
                className="p-2 rounded-lg bg-[#0d1815]/92 border border-white/15 text-[#e6dfd3] hover:border-[#d4af37] cursor-pointer"
              >
                <Pause className="w-4 h-4" />
              </button>
            </div>
          </div>

          {voice.voiceError && (
            <div className="pointer-events-auto self-end mt-1 px-3 py-1 rounded-lg bg-red-950/90 border border-red-400/40 text-[11px] text-red-200">
              {voice.voiceError}
            </div>
          )}

          {/* Waiting Room Overlay (when online room is waiting for players) */}
          {!match && (
            <div
              data-testid="friends-waiting-room"
              className="pointer-events-auto m-auto w-full max-w-md p-6 rounded-2xl bg-[#101c18]/96 border border-[#d4af37]/40 space-y-4 text-center"
            >
              <div className="text-xs font-semibold text-[#f4d06f]">
                SALA ONLINE · {room.teamMode ? 'PAREJAS 2V2' : `${room.playerCount} JUGADORES`} · {room.targetScore} PTS
              </div>
              <div className="font-mono-num text-3xl font-bold text-white tracking-wider" data-testid="waiting-room-code">
                {room.roomCode}
              </div>
              <p className="text-xs text-[#b8b0a2]">
                Comparte el enlace con tus amigos para que entren directo a esta mesa, o inicia completando con bots.
              </p>

              <button
                type="button"
                data-testid="copy-invite-link-btn"
                onClick={() => handleCopyInviteLink(room.roomCode)}
                className="w-full py-2 px-3 rounded-xl bg-emerald-800/70 hover:bg-emerald-700 border border-emerald-400/40 text-xs font-semibold text-emerald-100 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar Enlace para Amigos</span>
              </button>

              <div className="space-y-2 text-left">
                {room.seats.map((s) => (
                  <div
                    key={s.uid}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#0c1512] border border-white/10 text-xs"
                  >
                    <span className="font-semibold text-white">
                      {s.displayName}
                      {room.teamMode && (
                        <span className="ml-2 text-[10px] text-emerald-300">
                          (Pareja {(s.seat % 2) + 1})
                        </span>
                      )}
                    </span>
                    <span className="text-emerald-300">{s.rankTier} · Nv.{s.level}</span>
                  </div>
                ))}
              </div>

              <div className="flex gap-2 pt-2">
                {room.hostUid === user.uid && (
                  <button
                    type="button"
                    data-testid="waiting-start-btn"
                    onClick={() => wsRef.current?.send(JSON.stringify({ type: 'start_with_bots' }))}
                    className="flex-1 py-2.5 rounded-xl bg-[#d4af37] text-[#111513] font-bold text-sm hover:bg-[#e5c24f] cursor-pointer"
                  >
                    Iniciar Partida
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleReturnToTitle}
                  className="px-4 py-2.5 rounded-xl bg-white/10 text-white text-sm hover:bg-white/20 cursor-pointer"
                >
                  Salir
                </button>
              </div>
            </div>
          )}

          {/* Seated Opponents Anchored to Actual Seat Positions (Left / Top / Right) Across 2P, 3P, 4P & 2v2 */}
          {match && (
            <div className="relative flex-1 pointer-events-none">
              {/* Left Seat (West - Seat +1 in 3P and 4P) */}
              {opponents.length >= 2 && (
                <div
                  data-testid="seat-left"
                  className="absolute left-0.5 sm:left-2 top-[44%] -translate-y-1/2"
                >
                  <OpponentBadge
                    position="left"
                    player={opponents[0]}
                    seatVoice={room.seats.find((s) => s.uid === opponents[0].uid)}
                    turnTrack={room.turnMusicBySeat?.[opponents[0].seat]}
                    isTurn={match.currentTurnSeat === opponents[0].seat && match.phase === 'playing'}
                    teamLabel={
                      match.teamMode
                        ? opponents[0].seat % 2 === mySeatIndex % 2
                          ? 'Tu Pareja'
                          : 'Rival'
                        : undefined
                    }
                    isPartner={Boolean(match.teamMode && opponents[0].seat % 2 === mySeatIndex % 2)}
                  />
                </div>
              )}

              {/* Top Seat (North - Opposite player in 1v1 and 4P/2v2; omitted in 3P for balanced Left/Right symmetry) */}
              {(opponents.length === 1 || opponents.length >= 3) && (
                <div
                  data-testid="seat-top"
                  className="absolute left-1/2 -translate-x-1/2 top-1 sm:top-2"
                >
                  <OpponentBadge
                    position="top"
                    player={opponents.length === 1 ? opponents[0] : opponents[1]}
                    seatVoice={room.seats.find(
                      (s) => s.uid === (opponents.length === 1 ? opponents[0] : opponents[1]).uid,
                    )}
                    turnTrack={
                      room.turnMusicBySeat?.[(opponents.length === 1 ? opponents[0] : opponents[1]).seat]
                    }
                    isTurn={
                      match.currentTurnSeat ===
                        (opponents.length === 1 ? opponents[0] : opponents[1]).seat &&
                      match.phase === 'playing'
                    }
                    teamLabel={
                      match.teamMode
                        ? (opponents.length === 1 ? opponents[0] : opponents[1]).seat % 2 ===
                          mySeatIndex % 2
                          ? 'Tu Pareja'
                          : 'Rival'
                        : undefined
                    }
                    isPartner={Boolean(
                      match.teamMode &&
                        (opponents.length === 1 ? opponents[0] : opponents[1]).seat % 2 ===
                          mySeatIndex % 2,
                    )}
                  />
                </div>
              )}

              {/* Right Seat (East - Seat +2 in 3P or Seat +3 in 4P) */}
              {opponents.length >= 2 && (
                <div
                  data-testid="seat-right"
                  className="absolute right-0.5 sm:right-2 top-[44%] -translate-y-1/2"
                >
                  {(() => {
                    const rightPlayer = opponents.length === 2 ? opponents[1] : opponents[2];
                    return (
                      <OpponentBadge
                        position="right"
                        player={rightPlayer}
                        seatVoice={room.seats.find((s) => s.uid === rightPlayer.uid)}
                        turnTrack={room.turnMusicBySeat?.[rightPlayer.seat]}
                        isTurn={match.currentTurnSeat === rightPlayer.seat && match.phase === 'playing'}
                        teamLabel={
                          match.teamMode
                            ? rightPlayer.seat % 2 === mySeatIndex % 2
                              ? 'Tu Pareja'
                              : 'Rival'
                            : undefined
                        }
                        isPartner={Boolean(match.teamMode && rightPlayer.seat % 2 === mySeatIndex % 2)}
                      />
                    );
                  })()}
                </div>
              )}

              {/* Emote / Action Floating Banner */}
              {emoteBanner && (
                <div className="absolute top-20 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-xl bg-[#d4af37] text-[#111513] text-xs font-bold shadow-lg">
                  {emoteBanner.name}: {emoteBanner.text}
                </div>
              )}
            </div>
          )}

          {/* Unified Bottom Player Hand Dock */}
          {match && myPlayer && (
            <div className="pointer-events-auto mx-auto w-full max-w-5xl flex flex-col items-center gap-2">
              {/* Contextual choice / draw / pass bar + last move whisper */}
              <div className="flex flex-wrap items-center justify-center gap-3 px-4 py-2 rounded-xl bg-[#0d1815]/95 border border-[#d4af37]/45">
                {isMyTurn ? (
                  selectedTile && selectedTileSides.length > 1 ? (
                    <>
                      <span className="text-xs text-[#f5efe6] font-medium">
                        Elige extremo para [{selectedTile.a}|{selectedTile.b}]:
                      </span>
                      <button
                        type="button"
                        onClick={() => sendMove(selectedTile.id, 'left')}
                        className="px-3.5 py-1.5 rounded-lg bg-[#d4af37] text-[#111513] text-xs font-bold hover:bg-[#e5c24f] cursor-pointer"
                      >
                        Izquierda [{match.leftEnd}]
                      </button>
                      <button
                        type="button"
                        onClick={() => sendMove(selectedTile.id, 'right')}
                        className="px-3.5 py-1.5 rounded-lg bg-[#d4af37] text-[#111513] text-xs font-bold hover:bg-[#e5c24f] cursor-pointer"
                      >
                        Derecha [{match.rightEnd}]
                      </button>
                    </>
                  ) : !canPlayAny ? (
                    boneyardCount > 0 ? (
                      <button
                        type="button"
                        onClick={handleDrawBoneyard}
                        className="px-4 py-1.5 rounded-lg bg-[#d4af37] text-[#111513] text-xs font-bold hover:bg-[#e5c24f] cursor-pointer"
                      >
                        Robar del Pozo ({boneyardCount} fichas)
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handlePassTurn}
                        className="px-4 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-500 cursor-pointer"
                      >
                        Sin jugada · Pasar Turno
                      </button>
                    )
                  ) : (
                    <span className="text-xs font-semibold text-[#f4d06f]">
                      Tu turno · {match.lastActionText}
                    </span>
                  )
                ) : (
                  <span className="text-xs text-[#d5cec2]">{match.lastActionText}</span>
                )}
              </div>

              {/* Hand + Player Score Strip */}
              <div className="w-full px-3 sm:px-4 py-2 sm:py-2.5 rounded-2xl bg-[#0d1815]/94 border border-white/15 flex flex-col sm:flex-row items-center justify-between gap-2 sm:gap-3">
                <div className="flex items-center gap-2.5 shrink-0">
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={myPlayer.displayName}
                      className={`w-8 h-8 rounded-full object-cover border-2 ${
                        voice.isSpeaking ? 'border-emerald-400' : 'border-[#d4af37]'
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-8 h-8 rounded-full bg-[#152620] border-2 flex items-center justify-center text-[11px] font-bold text-[#f4d06f] ${
                        voice.isSpeaking ? 'border-emerald-400' : 'border-[#d4af37]'
                      }`}
                    >
                      {myPlayer.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <span>{myPlayer.displayName}</span>
                      {match.teamMode && (
                        <span className="text-[10px] font-bold text-emerald-300">
                          · Pareja {(mySeatIndex % 2) + 1}
                        </span>
                      )}
                      {isMyTurn && (
                        <span className="text-[#f4d06f] font-bold">· TURNO</span>
                      )}
                    </div>
                    <div className="text-xs text-[#b8b0a2] font-mono-num">
                      {match.teamMode ? 'Pareja: ' : 'Puntos: '}
                      <strong className="text-[#f4d06f]">
                        {match.teamMode ? match.teamScores[mySeatIndex % 2] : myPlayer.score}
                      </strong>{' '}
                      / {match.targetScore}
                      {boneyardCount > 0 ? ` · Pozo: ${boneyardCount}` : ''}
                    </div>
                  </div>
                </div>

                {/* Domino Hand Tiles */}
                <div className="flex items-center justify-center gap-1 sm:gap-2 flex-wrap sm:flex-nowrap" data-testid="player-hand">
                  {myPlayer.hand.map((tile) => {
                    const sides = isMyTurn
                      ? getValidSides(tile, match.leftEnd, match.rightEnd, match.board.length)
                      : [];
                    const valid = sides.length > 0;
                    return (
                      <DominoTileButton
                        key={tile.id}
                        tile={tile}
                        skinId={user.activeSkin}
                        playable={valid}
                        validSides={sides}
                        sameEnds={match.leftEnd === match.rightEnd}
                        boardEmpty={match.board.length === 0}
                        selected={selectedTileId === tile.id}
                        disabled={!isMyTurn}
                        onClick={() => handleHandTileClick(tile)}
                        onHoverChange={(hovered) => {
                          if (hovered && valid) {
                            setHoveredTileId(tile.id);
                          } else if (!hovered && hoveredTileId === tile.id) {
                            setHoveredTileId(null);
                          }
                        }}
                      />
                    );
                  })}
                </div>

                {/* Quick Emotes */}
                <div className="hidden lg:grid lg:grid-cols-2 gap-1 shrink-0">
                  {QUICK_EMOTES.map((txt) => (
                    <button
                      key={txt}
                      type="button"
                      onClick={() =>
                        wsRef.current?.send(JSON.stringify({ type: 'emote', text: txt }))
                      }
                      className="px-2 py-1 rounded-md bg-white/8 hover:bg-white/18 text-[11px] text-[#e6dfd3] cursor-pointer"
                    >
                      {txt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Round End Modal Overlay */}
          {match && match.phase === 'round_end' && match.lastRoundSummary && shellState === 'playing' && (
            <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-[#070d0b]/80 pointer-events-auto">
              <div className="w-full max-w-md p-6 rounded-2xl bg-[#101c18] border border-[#d4af37]/45 shadow-2xl space-y-4 text-center">
                <div className="text-xs font-semibold text-[#f4d06f] tracking-wider">
                  FIN DE RONDA {match.lastRoundSummary.roundNumber}
                </div>
                <h3 className="font-display text-2xl font-bold text-white">
                  {match.lastRoundSummary.reason === 'tie_blocked'
                    ? 'Tranca Empatada'
                    : match.teamMode && match.lastRoundSummary.winnerSeat !== null
                      ? `¡Gana Pareja ${(match.lastRoundSummary.winnerSeat % 2) + 1} (${match.lastRoundSummary.winnerName})!`
                      : `¡Gana ${match.lastRoundSummary.winnerName}!`}
                </h3>
                {match.lastRoundSummary.capicua && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#d4af37]/20 text-[#f4d06f] text-xs font-bold">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>BONO CAPICÚA (+25 pts)</span>
                  </div>
                )}
                <p className="text-sm text-[#d5cec2] tabular-nums">
                  {match.lastRoundSummary.pointsAwarded > 0
                    ? `Suma +${match.lastRoundSummary.pointsAwarded} puntos al marcador.`
                    : 'Nadie suma puntos en este empate.'}
                </p>

                <div className="space-y-1.5 text-left bg-[#0c1512] p-3.5 rounded-xl border border-white/10">
                  {match.players.map((p) => (
                    <div key={p.uid} className="flex justify-between text-xs">
                      <span className="text-[#e6dfd3] font-medium">
                        {p.displayName}
                        {match.teamMode && (
                          <span className="ml-1.5 text-[10px] text-emerald-300">
                            (P{(p.seat % 2) + 1})
                          </span>
                        )}
                      </span>
                      <span className="font-mono-num text-[#f4d06f]">
                        {match.teamMode ? match.teamScores[p.seat % 2] : p.score} pts (mano:{' '}
                        {match.lastRoundSummary?.remainingPipsBySeat[p.seat] ?? 0})
                      </span>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleNextRound}
                  className="w-full py-3 rounded-xl bg-[#d4af37] text-[#111513] font-bold text-sm hover:bg-[#e5c24f] cursor-pointer"
                >
                  Siguiente Ronda
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SCREEN 3: PAUSE MODAL                                                 */}
      {/* ===================================================================== */}
      {shellState === 'paused' && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#070d0b]/85 pointer-events-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Juego en pausa"
        >
          <div className="w-full max-w-sm p-6 rounded-2xl bg-[#101c18] border border-[#d4af37]/40 shadow-2xl space-y-5 text-center">
            <h2 className="font-display text-2xl font-bold text-white">Partida en Pausa</h2>
            <p className="text-xs text-[#b8b0a2]">
              Mesa {room?.roomCode} · {match ? `Ronda ${match.roundNumber}` : 'Sala'}
            </p>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setShellState('playing')}
                className="w-full py-3 rounded-xl bg-[#d4af37] text-[#111513] font-bold text-sm hover:bg-[#e5c24f] cursor-pointer"
              >
                Continuar Partida
              </button>
              <button
                type="button"
                onClick={handleRematch}
                className="w-full py-3 rounded-xl bg-white/10 text-white font-semibold text-sm hover:bg-white/20 cursor-pointer flex items-center justify-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reiniciar Mesa</span>
              </button>
              <button
                type="button"
                onClick={handleReturnToTitle}
                className="w-full py-3 rounded-xl bg-white/5 text-[#c7c0b3] font-medium text-sm hover:bg-white/15 cursor-pointer"
              >
                Salir al Club
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SCREEN 4: MATCH VICTORY / GAME OVER MODAL                             */}
      {/* ===================================================================== */}
      {shellState === 'gameover' && match && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#070d0b]/85 pointer-events-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Resultado de la partida"
        >
          {(() => {
            const didWin =
              match.teamMode && match.winnerTeam !== null
                ? match.winnerTeam === (mySeatIndex % 2)
                : match.winnerSeat === mySeatIndex;
            const winner = match.players[match.winnerSeat ?? 0];
            return (
              <div className="w-full max-w-md p-6 rounded-2xl bg-[#101c18] border border-[#d4af37]/50 shadow-2xl space-y-5 text-center">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-[#d4af37]/15 border border-[#d4af37]/40 flex items-center justify-center">
                  <Trophy className={`w-7 h-7 ${didWin ? 'text-[#f4d06f]' : 'text-[#9c9488]'}`} />
                </div>

                <div>
                  <div className="text-xs font-semibold text-[#f4d06f]">
                    {didWin ? 'VICTORIA IMPERIAL' : 'PARTIDA FINALIZADA'}
                  </div>
                  <h2 className="font-display text-3xl font-bold text-white mt-1">
                    {didWin
                      ? match.teamMode
                        ? '¡Ganó tu Pareja!'
                        : '¡Dominaste la Mesa!'
                      : match.teamMode && match.winnerTeam !== null
                        ? `Ganó la Pareja ${match.winnerTeam + 1}`
                        : `Ganó ${winner?.displayName}`}
                  </h2>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div className="p-3 rounded-xl bg-[#0c1512] border border-white/10">
                    <div className="text-[11px] text-[#9c9488]">
                      {match.teamMode ? 'Tu Pareja' : 'Tu Puntuación'}
                    </div>
                    <div className="font-mono-num text-lg font-bold text-white">
                      {match.teamMode
                        ? match.teamScores[mySeatIndex % 2]
                        : myPlayer?.score ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0c1512] border border-white/10">
                    <div className="text-[11px] text-[#9c9488]">Monedas</div>
                    <div className="font-mono-num text-lg font-bold text-[#f4d06f]">
                      {matchRewardSummary
                        ? `${matchRewardSummary.coinDelta >= 0 ? '+' : ''}${matchRewardSummary.coinDelta}`
                        : didWin
                          ? `+${match.potCoins}`
                          : `-${match.anteCoins}`}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0c1512] border border-white/10">
                    <div className="text-[11px] text-[#9c9488]">ELO / XP</div>
                    <div className="font-mono-num text-lg font-bold text-emerald-300">
                      {matchRewardSummary
                        ? `${matchRewardSummary.eloDelta >= 0 ? '+' : ''}${matchRewardSummary.eloDelta} / +${matchRewardSummary.xpDelta}`
                        : '+45 XP'}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 text-left bg-[#0c1512] p-3.5 rounded-xl border border-white/10">
                  {match.players.map((p) => {
                    const playerWon =
                      match.teamMode && match.winnerTeam !== null
                        ? p.seat % 2 === match.winnerTeam
                        : p.seat === match.winnerSeat;
                    return (
                      <div key={p.uid} className="flex justify-between text-xs">
                        <span className={playerWon ? 'text-[#f4d06f] font-bold' : 'text-[#d5cec2]'}>
                          {p.displayName}
                          {match.teamMode && (
                            <span className="ml-1.5 text-[10px] text-emerald-300">
                              (Pareja {(p.seat % 2) + 1})
                            </span>
                          )}
                        </span>
                        <span className="font-mono-num text-white">
                          {match.teamMode ? match.teamScores[p.seat % 2] : p.score} pts
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    data-start="true"
                    onClick={handleRematch}
                    className="flex-1 py-3 rounded-xl bg-[#d4af37] text-[#111513] font-bold text-sm hover:bg-[#e5c24f] cursor-pointer"
                  >
                    Jugar de Nuevo
                  </button>
                  <button
                    type="button"
                    onClick={handleReturnToTitle}
                    className="px-4 py-3 rounded-xl bg-white/10 text-white font-semibold text-sm hover:bg-white/20 cursor-pointer"
                  >
                    Ir al Club
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* In-Match Per-Turn Music Search & Player */}
      {room && match && (
        <TurnMusicDrawer
          isOpen={musicDrawerOpen}
          onClose={() => setMusicDrawerOpen(false)}
          players={match.players}
          mySeatIndex={mySeatIndex}
          currentTurnSeat={match.currentTurnSeat}
          turnMusicBySeat={room.turnMusicBySeat || {}}
          onAssignTrack={(seat, track) => {
            wsRef.current?.send(JSON.stringify({ type: 'set_turn_music', seat, track }));
            showToast(`Música asignada a ${match.players[seat]?.displayName}`);
          }}
          onClearTrack={(seat) => {
            wsRef.current?.send(JSON.stringify({ type: 'clear_turn_music', seat }));
          }}
          onNowPlayingChange={(track, isPlaying) => {
            setNowPlayingMusic((prev) =>
              prev.track?.id === track?.id && prev.isPlaying === isPlaying
                ? prev
                : { track, isPlaying },
            );
          }}
        />
      )}

      {/* Lobby / Ranked / Profile / Studio / Admin Modals */}
      <LobbyModals
        activeTab={modalTab}
        onClose={() => setModalTab(null)}
        onSwitchTab={setModalTab}
        user={user}
        isAuthenticated={isAuthenticated}
        idToken={idToken}
        adminToken={adminToken}
        onAdminAuthenticated={(tok, adminProf) => {
          setAdminToken(tok);
          if (adminProf) setUser(adminProf);
        }}
        onSignInGoogle={handleSignInGoogle}
        onSignOut={handleSignOut}
        onUserUpdated={setUser}
        onJoinOrCreateRoom={connectAndJoinRoom}
        onMusicTrackReady={(url, title) => setMusicPlayer({ url, title })}
      />

      {/* Toast Notice */}
      {toastText && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#162721] border border-[#d4af37]/50 text-xs font-semibold text-[#f5efe6] shadow-xl">
          {toastText}
        </div>
      )}
    </div>
  );
}

function OpponentBadge({
  position,
  player,
  seatVoice,
  turnTrack,
  isTurn,
  teamLabel,
  isPartner = false,
}: {
  position: 'left' | 'top' | 'right';
  player: {
    displayName: string;
    avatarUrl?: string;
    score: number;
    hand: DominoTile[];
    handCount?: number;
    rankTier: string;
    level: number;
  };
  seatVoice?: { voiceActive?: boolean; voiceMuted?: boolean };
  turnTrack?: TurnMusicTrack;
  isTurn: boolean;
  teamLabel?: string;
  isPartner?: boolean;
}) {
  const count = player.handCount ?? player.hand.length;
  const tileCount = Math.min(7, count);

  const containerClass =
    position === 'top'
      ? 'flex flex-col items-center gap-1.5'
      : position === 'left'
        ? 'flex flex-row items-center gap-1.5 sm:gap-2'
        : 'flex flex-row-reverse items-center gap-1.5 sm:gap-2';

  return (
    <div className={containerClass}>
      <div
        className={`px-2 py-1.5 sm:px-3 sm:py-2 rounded-xl border transition-colors ${
          isTurn
            ? 'bg-[#1a2e26]/95 border-[#f4d06f] shadow-[0_0_16px_rgba(244,208,111,0.28)]'
            : isPartner
              ? 'bg-[#0e221b]/94 border-emerald-400/50'
              : 'bg-[#0d1815]/92 border-white/15'
        }`}
      >
        <div className="flex items-center gap-1.5 sm:gap-2">
          {player.avatarUrl ? (
            <img
              src={player.avatarUrl}
              alt={player.displayName}
              className="w-5 h-5 sm:w-6 sm:h-6 rounded-full object-cover border border-[#d4af37]/60 shrink-0"
            />
          ) : (
            <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-[#152620] border border-[#d4af37]/40 flex items-center justify-center text-[9px] sm:text-[10px] font-bold text-[#f4d06f] shrink-0">
              {player.displayName.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <span className="text-[10px] sm:text-xs font-semibold text-white truncate max-w-[66px] sm:max-w-[115px]">
                {player.displayName}
              </span>
              {teamLabel && (
                <span
                  className={`text-[9px] sm:text-[10px] font-bold ${
                    isPartner ? 'text-emerald-300' : 'text-[#b8b0a2]'
                  }`}
                >
                  · {teamLabel}
                </span>
              )}
              {seatVoice?.voiceActive && (
                <span
                  className={`text-[9px] sm:text-[10px] ${seatVoice.voiceMuted ? 'text-red-300' : 'text-emerald-300'}`}
                  title="En chat de voz"
                >
                  ●
                </span>
              )}
              {isTurn && <span className="hidden sm:inline text-[11px] font-bold text-[#f4d06f]">· Turno</span>}
            </div>
            <div className="text-[9px] sm:text-[11px] text-[#b8b0a2] font-mono-num whitespace-nowrap">
              {player.score}p · {count}f
              <span className="hidden sm:inline"> · {player.rankTier}</span>
            </div>
            {turnTrack && (
              <div className="hidden sm:block text-[10px] text-[#f4d06f] truncate max-w-[145px]">
                ♪ {turnTrack.title}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Face-down mini domino tiles anchored directly in front of each seat */}
      {tileCount > 0 && (
        <div
          className={
            position === 'top'
              ? 'flex flex-row gap-1 opacity-85'
              : 'hidden sm:flex flex-col gap-1 opacity-85'
          }
          aria-hidden="true"
        >
          {Array.from({ length: tileCount }).map((_, idx) => (
            <div
              key={idx}
              className={
                position === 'top'
                  ? 'w-2.5 h-4 sm:w-3 sm:h-5 rounded-[3px] bg-[#eae2d2] border border-[#19191b]/35 shadow-sm'
                  : 'w-5 h-2.5 rounded-[3px] bg-[#eae2d2] border border-[#19191b]/35 shadow-sm'
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

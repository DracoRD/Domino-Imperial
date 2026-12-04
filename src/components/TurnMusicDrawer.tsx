import { useCallback, useEffect, useRef, useState } from 'react';
import { Disc3, Pause, Play, Search, Trash2, Volume2, X } from 'lucide-react';
import { PlayerState } from '../game/dominoEngine';

export interface TurnMusicTrack {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string;
  previewUrl: string;
  pickedBy?: string;
  assignedAt?: number;
}

interface ActiveTurnTrack {
  seat: number;
  track: TurnMusicTrack;
}

interface TurnMusicDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  players: PlayerState[];
  mySeatIndex: number;
  currentTurnSeat: number;
  turnMusicBySeat: Record<number, TurnMusicTrack>;
  onAssignTrack: (seat: number, track: TurnMusicTrack) => void;
  onClearTrack: (seat: number) => void;
  onNowPlayingChange?: (track: TurnMusicTrack | null, isPlaying: boolean) => void;
}

const QUICK_GENRES = ['Salsa', 'Bolero', 'Reggaetón', 'Merengue', 'Bachata', 'Jazz Lounge'];

export default function TurnMusicDrawer({
  isOpen,
  onClose,
  players,
  mySeatIndex,
  currentTurnSeat,
  turnMusicBySeat,
  onAssignTrack,
  onClearTrack,
  onNowPlayingChange,
}: TurnMusicDrawerProps) {
  const [targetSeat, setTargetSeat] = useState<number>(mySeatIndex);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TurnMusicTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [autoPlayTurns, setAutoPlayTurns] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(0.55);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [playingEntry, setPlayingEntry] = useState<ActiveTurnTrack | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playingEntryRef = useRef<ActiveTurnTrack | null>(null);
  const isPlayingRef = useRef(false);
  const previewUrlRef = useRef<string | null>(null);
  const queuedEntryRef = useRef<ActiveTurnTrack | null>(null);
  const lastSeenAssignedAtRef = useRef<number>(0);
  const justFinishedKeyRef = useRef<string | null>(null);
  const onNowPlayingChangeRef = useRef(onNowPlayingChange);
  onNowPlayingChangeRef.current = onNowPlayingChange;

  playingEntryRef.current = playingEntry;
  isPlayingRef.current = isPlaying;
  previewUrlRef.current = previewUrl;

  const currentTurnTrack = turnMusicBySeat[currentTurnSeat] || null;
  const displayedTrack = playingEntry?.track || currentTurnTrack || null;
  const activeUrl = previewUrl || displayedTrack?.previewUrl || '';

  useEffect(() => {
    setTargetSeat(mySeatIndex);
  }, [mySeatIndex]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
  }, [volume]);

  useEffect(() => {
    onNowPlayingChangeRef.current?.(playingEntry?.track || null, isPlaying);
  }, [playingEntry, isPlaying]);

  const startPlayingEntry = useCallback((seat: number, track: TurnMusicTrack) => {
    const audio = audioRef.current;
    if (!audio) return;

    queuedEntryRef.current = null;
    justFinishedKeyRef.current = null;
    setPreviewUrl(null);

    const nextEntry: ActiveTurnTrack = { seat, track };
    playingEntryRef.current = nextEntry;
    setPlayingEntry(nextEntry);

    if (audio.src !== track.previewUrl) {
      audio.src = track.previewUrl;
      audio.load();
    }

    audio
      .play()
      .then(() => {
        isPlayingRef.current = true;
        setIsPlaying(true);
      })
      .catch(() => {
        isPlayingRef.current = false;
        setIsPlaying(false);
      });
  }, []);

  // Detect newly assigned tracks (e.g. from another player putting their music)
  useEffect(() => {
    let newestSeat = -1;
    let newestTrack: TurnMusicTrack | null = null;
    let maxAssignedAt = lastSeenAssignedAtRef.current;

    for (const [seatKey, track] of Object.entries(turnMusicBySeat)) {
      const ts = track.assignedAt || 0;
      if (ts > maxAssignedAt) {
        maxAssignedAt = ts;
        newestSeat = Number(seatKey);
        newestTrack = track;
      }
    }

    if (newestTrack && newestSeat >= 0) {
      lastSeenAssignedAtRef.current = maxAssignedAt;
      if (previewUrlRef.current) return;

      const currentlySounding = Boolean(playingEntryRef.current && isPlayingRef.current);
      if (!currentlySounding && autoPlayTurns) {
        // Nothing is currently playing -> start the newly placed track right away
        startPlayingEntry(newestSeat, newestTrack);
      } else if (
        currentlySounding &&
        playingEntryRef.current &&
        playingEntryRef.current.track.previewUrl !== newestTrack.previewUrl
      ) {
        // A song is currently playing -> let it finish completely, then queue this new track
        queuedEntryRef.current = { seat: newestSeat, track: newestTrack };
      }
    }
  }, [turnMusicBySeat, autoPlayTurns, startPlayingEntry]);

  // Turn changes NEVER stop or interrupt a currently playing song.
  // Only if nothing is playing yet, start the current turn player's track (unless it literally just ended).
  useEffect(() => {
    if (previewUrlRef.current) return;
    if (!autoPlayTurns) return;

    const currentlySounding = Boolean(playingEntryRef.current && isPlayingRef.current);
    if (currentlySounding) {
      return;
    }

    if (!currentTurnTrack) {
      return;
    }

    const candidateKey = `${currentTurnSeat}:${currentTurnTrack.id}`;
    if (justFinishedKeyRef.current === candidateKey) {
      return;
    }

    startPlayingEntry(currentTurnSeat, currentTurnTrack);
  }, [currentTurnSeat, currentTurnTrack, autoPlayTurns, startPlayingEntry]);

  // Cleanup audio on unmount (e.g. exiting match)
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio) {
        audio.pause();
        audio.src = '';
      }
    };
  }, []);

  async function runSearch(searchTerm: string) {
    const clean = searchTerm.trim();
    if (!clean) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/music/search?q=${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error buscando canciones');
      setResults(data.tracks || []);
    } catch (e: any) {
      setSearchError(e.message || 'No se pudo buscar música.');
    } finally {
      setSearching(false);
    }
  }

  function handleTogglePreview(track: TurnMusicTrack) {
    const audio = audioRef.current;
    if (!audio) return;
    if (previewUrl === track.previewUrl && isPlaying) {
      audio.pause();
      setIsPlaying(false);
      setPreviewUrl(null);
      return;
    }
    setPreviewUrl(track.previewUrl);
    audio.src = track.previewUrl;
    audio
      .play()
      .then(() => setIsPlaying(true))
      .catch(() => setIsPlaying(false));
  }

  function handleToggleTurnPlay() {
    const audio = audioRef.current;
    if (!audio || !activeUrl) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      if (!playingEntry && displayedTrack) {
        startPlayingEntry(currentTurnSeat, displayedTrack);
        return;
      }
      if (audio.src !== activeUrl) audio.src = activeUrl;
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }

  function handlePickTrack(track: TurnMusicTrack) {
    setPreviewUrl(null);
    const localTimestamp = Date.now();
    const stampedTrack: TurnMusicTrack = { ...track, assignedAt: localTimestamp };
    onAssignTrack(targetSeat, stampedTrack);

    const currentlySounding = Boolean(playingEntryRef.current && isPlayingRef.current);
    if (!currentlySounding) {
      lastSeenAssignedAtRef.current = Math.max(lastSeenAssignedAtRef.current, localTimestamp);
      startPlayingEntry(targetSeat, stampedTrack);
    } else if (playingEntryRef.current?.track.previewUrl !== track.previewUrl) {
      // Queue so the current song keeps playing until it finishes
      queuedEntryRef.current = { seat: targetSeat, track: stampedTrack };
    }
  }

  function handleAudioEnded() {
    if (previewUrlRef.current) {
      setPreviewUrl(null);
      setIsPlaying(false);
      return;
    }

    const finished = playingEntryRef.current;
    if (finished) {
      justFinishedKeyRef.current = `${finished.seat}:${finished.track.id}`;
    }

    playingEntryRef.current = null;
    isPlayingRef.current = false;
    setPlayingEntry(null);
    setIsPlaying(false);

    if (!autoPlayTurns) return;

    // 1. If another song was queued while the previous song finished, play it next
    const queued = queuedEntryRef.current;
    if (queued) {
      queuedEntryRef.current = null;
      startPlayingEntry(queued.seat, queued.track);
      return;
    }

    // 2. Otherwise, if the active turn belongs to another seat that already has a track, play it
    const activeTrack = turnMusicBySeat[currentTurnSeat];
    if (
      activeTrack &&
      (!finished || currentTurnSeat !== finished.seat || activeTrack.id !== finished.track.id)
    ) {
      startPlayingEntry(currentTurnSeat, activeTrack);
    }
  }

  const activePlayer = players[currentTurnSeat];
  const playingSeatOwner = playingEntry ? players[playingEntry.seat] : null;

  return (
    <>
      <audio ref={audioRef} onEnded={handleAudioEnded} />

      {isOpen && (
        <div
          data-testid="turn-music-drawer"
          className="fixed inset-0 z-40 flex items-end sm:items-center justify-center sm:justify-end p-0 sm:p-4 bg-[#070d0b]/70 pointer-events-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Buscador de música por turno"
        >
          <div className="w-full sm:max-w-md max-h-[82vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#101c18] border border-[#d4af37]/40 shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 bg-[#0c1512] border-b border-white/10">
              <div className="flex items-center gap-2">
                <Disc3 className={`w-4 h-4 text-[#f4d06f] ${isPlaying ? 'animate-spin' : ''}`} />
                <span className="text-sm font-semibold text-white">Música por Turno</span>
              </div>
              <button
                type="button"
                data-testid="close-music-drawer"
                onClick={onClose}
                aria-label="Cerrar buscador de música"
                className="p-1.5 rounded-lg text-[#c7c0b3] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Now Playing / Continuous Turn Player Controls */}
            <div className="p-3.5 bg-[#15241f] border-b border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-[#f4d06f]">
                    {playingEntry && isPlaying
                      ? `Sonando · de ${playingSeatOwner?.displayName || 'Jugador'}`
                      : `Turno actual: ${activePlayer?.displayName || 'Jugador'}`}
                  </div>
                  <div className="text-xs text-white font-medium truncate">
                    {displayedTrack
                      ? `${displayedTrack.title} — ${displayedTrack.artist}`
                      : 'Sin canción sonando — elige una abajo'}
                  </div>
                  {queuedEntryRef.current && isPlaying && (
                    <div className="text-[10px] text-emerald-300 truncate mt-0.5">
                      Siguiente al terminar: {queuedEntryRef.current.track.title}
                    </div>
                  )}
                </div>
                {displayedTrack && (
                  <button
                    type="button"
                    onClick={handleToggleTurnPlay}
                    className="p-2 rounded-lg bg-[#d4af37] text-[#111513] hover:bg-[#e5c24f] cursor-pointer shrink-0"
                    aria-label={isPlaying ? 'Pausar música' : 'Reproducir música'}
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 text-xs">
                <label className="flex items-center gap-1.5 text-[#d5cec2] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPlayTurns}
                    onChange={(e) => setAutoPlayTurns(e.target.checked)}
                    className="accent-[#d4af37]"
                  />
                  <span>Continuar hasta acabar canción</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[#b8b0a2]" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    aria-label="Volumen de música"
                    className="w-20 accent-[#d4af37]"
                  />
                </div>
              </div>
            </div>

            {/* Seat Turn Selector */}
            <div className="p-3 border-b border-white/10 space-y-2">
              <div className="text-[11px] text-[#b8b0a2]">Asignar canción al jugador:</div>
              <div className="grid grid-cols-2 gap-1.5">
                {players.map((p) => {
                  const assigned = turnMusicBySeat[p.seat];
                  const active = targetSeat === p.seat;
                  return (
                    <div
                      key={p.uid}
                      className={`flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg border text-xs ${
                        active
                          ? 'bg-[#d4af37]/20 border-[#d4af37] text-white'
                          : 'bg-[#0c1512] border-white/10 text-[#c7c0b3]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setTargetSeat(p.seat)}
                        className="flex-1 text-left truncate cursor-pointer font-medium"
                      >
                        {p.seat === mySeatIndex ? `${p.displayName} (Tú)` : p.displayName}
                        {assigned && (
                          <span className="block text-[10px] text-emerald-300 truncate">
                            ♪ {assigned.title}
                          </span>
                        )}
                      </button>
                      {assigned && (
                        <button
                          type="button"
                          onClick={() => onClearTrack(p.seat)}
                          aria-label={`Quitar canción de ${p.displayName}`}
                          className="p-1 text-[#9c9488] hover:text-red-300 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Search Input & Genre Pills */}
            <div className="p-3 space-y-2 border-b border-white/10">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch(query);
                }}
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#9c9488] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar canción o artista..."
                    data-testid="music-search-input"
                    className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#0c1512] border border-white/15 text-xs text-white placeholder-[#7f786b] focus:outline-none focus:border-[#d4af37]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  data-testid="music-search-submit"
                  className="px-3.5 py-2 rounded-lg bg-[#d4af37] text-[#111513] font-semibold text-xs hover:bg-[#e5c24f] cursor-pointer disabled:opacity-50"
                >
                  {searching ? '...' : 'Buscar'}
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_GENRES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setQuery(g);
                      runSearch(g);
                    }}
                    className="px-2 py-1 rounded-md bg-white/8 hover:bg-white/15 text-[11px] text-[#e6dfd3] cursor-pointer"
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            {/* Search Results */}
            <div className="flex-1 overflow-y-auto salon-scroll p-3 space-y-2">
              {searchError && (
                <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-400/40 text-xs text-red-200">
                  {searchError}
                </div>
              )}

              {results.length === 0 && !searching && (
                <p className="text-xs text-[#9c9488] text-center py-6">
                  La música suena completa sin cortarse al jugar hasta terminar o cuando otro jugador ponga su canción.
                </p>
              )}

              {results.map((track) => {
                const isPreviewing = previewUrl === track.previewUrl && isPlaying;
                return (
                  <div
                    key={track.id}
                    className="flex items-center justify-between gap-2.5 p-2 rounded-xl bg-[#15241f] border border-white/10"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {track.artworkUrl ? (
                        <img
                          src={track.artworkUrl}
                          alt={track.title}
                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-[#0c1512] flex items-center justify-center shrink-0">
                          <Disc3 className="w-4 h-4 text-[#f4d06f]" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">{track.title}</div>
                        <div className="text-[11px] text-[#b8b0a2] truncate">{track.artist}</div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTogglePreview(track)}
                        aria-label={isPreviewing ? 'Detener vista previa' : 'Escuchar vista previa'}
                        className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      >
                        {isPreviewing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePickTrack(track)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#d4af37] hover:bg-[#e5c24f] text-[#111513] text-[11px] font-bold cursor-pointer"
                      >
                        Poner
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

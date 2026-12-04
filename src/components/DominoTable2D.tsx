import { useMemo } from 'react';
import {
  BoardEndPreview,
  BoardSide,
  ChainDir,
  computeBoardLayoutWithEnds,
  DominoMatchState,
  DominoTile,
  getValidSides,
} from '../game/dominoEngine';
import { getSkinSpec, getTableThemeSpec } from '../game/catalog';

interface DominoTable2DProps {
  gameState: 'title' | 'playing' | 'paused' | 'gameover';
  match: (DominoMatchState & { boneyardCount?: number }) | null;
  activeSkin: string;
  activeTableTheme: string;
  previewTile: DominoTile | null;
  isPreviewSelected: boolean;
  isMyTurn: boolean;
  mySeatIndex: number;
  canDrawFromBoneyard: boolean;
  onSelectEnd: (side: BoardSide) => void;
  onDrawBoneyard: () => void;
}

function getSvgPipCoords(value: number): Array<[number, number]> {
  const c = 0.5;
  const lo = 0.24;
  const hi = 0.76;
  switch (value) {
    case 1:
      return [[c, c]];
    case 2:
      return [[lo, lo], [hi, hi]];
    case 3:
      return [[lo, lo], [c, c], [hi, hi]];
    case 4:
      return [[lo, lo], [hi, lo], [lo, hi], [hi, hi]];
    case 5:
      return [[lo, lo], [hi, lo], [c, c], [lo, hi], [hi, hi]];
    case 6:
      return [[lo, 0.22], [hi, 0.22], [lo, 0.5], [hi, 0.5], [lo, 0.78], [hi, 0.78]];
    default:
      return [];
  }
}

interface SvgDominoProps {
  x: number;
  y: number;
  width: number;
  height: number;
  orientation: 'horizontal' | 'vertical';
  firstHalfPip: number;
  secondHalfPip: number;
  skinId: string;
  isLatest?: boolean;
  isGhost?: boolean;
  isClickable?: boolean;
  onClick?: () => void;
  testId?: string;
}

function SvgDomino({
  x,
  y,
  width,
  height,
  orientation,
  firstHalfPip,
  secondHalfPip,
  skinId,
  isLatest = false,
  isGhost = false,
  isClickable = false,
  onClick,
  testId,
}: SvgDominoProps) {
  const skin = getSkinSpec(skinId);
  const leftX = x - width / 2;
  const topY = y - height / 2;
  const isHoriz = orientation === 'horizontal';
  const gradId = `skin-grad-${skin.id}`;

  const firstCoords = getSvgPipCoords(firstHalfPip);
  const secondCoords = getSvgPipCoords(secondHalfPip);
  const isLuxuryPattern =
    skin.pattern === 'obsidian' ||
    skin.pattern === 'ruby' ||
    skin.pattern === 'sapphire' ||
    skin.pattern === 'carbon';

  return (
    <g
      transform={`translate(${leftX}, ${topY})`}
      onClick={isClickable ? onClick : undefined}
      data-testid={testId}
      style={{
        cursor: isClickable ? 'pointer' : 'default',
        opacity: isGhost ? 0.92 : 1,
      }}
    >
      {/* Subtle overhead contact shadow */}
      {!isGhost && (
        <rect
          x={0.035}
          y={0.055}
          width={width}
          height={height}
          rx={0.08}
          fill="rgba(0,0,0,0.42)"
        />
      )}

      {/* Exact outer footprint (0-gap butt joint along flat edges) */}
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        rx={0.07}
        fill={isGhost ? '#162c24' : `url(#${gradId})`}
        stroke={isGhost ? '#f4d06f' : isLatest ? '#f4d06f' : 'rgba(0,0,0,0.58)'}
        strokeWidth={isGhost ? 0.045 : isLatest ? 0.042 : 0.024}
        strokeDasharray={isGhost ? '0.12 0.06' : undefined}
      />

      {/* Carbon weave texture overlay */}
      {!isGhost && skin.pattern === 'carbon' && (
        <rect
          x={0.02}
          y={0.02}
          width={width - 0.04}
          height={height - 0.04}
          rx={0.06}
          fill="url(#carbon-weave)"
          opacity={0.45}
        />
      )}

      {/* Inner beveled highlight rim */}
      {!isGhost && (
        <rect
          x={0.038}
          y={0.038}
          width={width - 0.076}
          height={height - 0.076}
          rx={0.05}
          fill="none"
          stroke={isLatest ? 'rgba(244,208,111,0.85)' : skin.accentColor}
          strokeOpacity={isLatest ? 0.95 : isLuxuryPattern ? 0.55 : 0.3}
          strokeWidth={isLuxuryPattern ? 0.022 : 0.018}
        />
      )}

      {/* Luxury corner accent studs on high-tier skins */}
      {!isGhost && isLuxuryPattern && (
        <>
          <circle cx={0.11} cy={0.11} r={0.02} fill={skin.accentColor} fillOpacity={0.7} />
          <circle cx={width - 0.11} cy={0.11} r={0.02} fill={skin.accentColor} fillOpacity={0.7} />
          <circle cx={0.11} cy={height - 0.11} r={0.02} fill={skin.accentColor} fillOpacity={0.7} />
          <circle cx={width - 0.11} cy={height - 0.11} r={0.02} fill={skin.accentColor} fillOpacity={0.7} />
        </>
      )}

      {/* Center divider line & brass spinner pin */}
      {isHoriz ? (
        <line
          x1={1}
          y1={0.1}
          x2={1}
          y2={height - 0.1}
          stroke={isGhost ? '#f4d06f' : skin.accentColor}
          strokeWidth={0.03}
          strokeLinecap="round"
        />
      ) : (
        <line
          x1={0.1}
          y1={1}
          x2={width - 0.1}
          y2={1}
          stroke={isGhost ? '#f4d06f' : skin.accentColor}
          strokeWidth={0.03}
          strokeLinecap="round"
        />
      )}

      <circle
        cx={width / 2}
        cy={height / 2}
        r={0.05}
        fill={isGhost ? '#f4d06f' : skin.accentColor}
      />

      {/* First half pips (left if horizontal, top if vertical) */}
      {firstCoords.map(([px, py], idx) => (
        <g key={`f-${idx}`}>
          {!isGhost && isLuxuryPattern && (
            <circle cx={px} cy={py} r={0.102} fill="rgba(0,0,0,0.32)" />
          )}
          <circle
            cx={px}
            cy={py}
            r={0.088}
            fill={isGhost ? '#f4d06f' : skin.pipColor}
          />
        </g>
      ))}

      {/* Second half pips (right if horizontal, bottom if vertical) */}
      {secondCoords.map(([px, py], idx) => (
        <g key={`s-${idx}`}>
          {!isGhost && isLuxuryPattern && (
            <circle cx={isHoriz ? 1 + px : px} cy={isHoriz ? py : 1 + py} r={0.102} fill="rgba(0,0,0,0.32)" />
          )}
          <circle
            cx={isHoriz ? 1 + px : px}
            cy={isHoriz ? py : 1 + py}
            r={0.088}
            fill={isGhost ? '#f4d06f' : skin.pipColor}
          />
        </g>
      ))}

      {/* Ghost pulse label when clickable target */}
      {isGhost && isClickable && (
        <text
          x={width / 2}
          y={height + 0.28}
          textAnchor="middle"
          fill="#f4d06f"
          fontSize="0.22"
          fontWeight="700"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          JUGAR AQUÍ
        </text>
      )}
    </g>
  );
}

function SvgSkinDefs({ usedSkinIds }: { usedSkinIds: string[] }) {
  return (
    <defs>
      <pattern id="carbon-weave" width="0.16" height="0.16" patternUnits="userSpaceOnUse">
        <rect width="0.08" height="0.08" fill="rgba(255,255,255,0.08)" />
        <rect x="0.08" y="0.08" width="0.08" height="0.08" fill="rgba(255,255,255,0.08)" />
      </pattern>
      {usedSkinIds.map((id) => {
        const s = getSkinSpec(id);
        return (
          <linearGradient key={id} id={`skin-grad-${s.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={s.bodyColor} />
            <stop offset="100%" stopColor={s.bodyColorEnd} />
          </linearGradient>
        );
      })}
    </defs>
  );
}

function getEndBadgeOffset(dir: ChainDir, edgeX: number, edgeY: number): { x: number; y: number } {
  switch (dir) {
    case 'R':
      return { x: edgeX + 0.36, y: edgeY };
    case 'L':
      return { x: edgeX - 0.36, y: edgeY };
    case 'D':
      return { x: edgeX, y: edgeY + 0.36 };
    case 'U':
      return { x: edgeX, y: edgeY - 0.36 };
  }
}

const TITLE_SHOWCASE_BOARD = [
  { tile: { id: '1-4', a: 1, b: 4 }, leftPip: 4, rightPip: 1, isDouble: false, placedBySeat: 0, chainIndex: -3 },
  { tile: { id: '3-1', a: 3, b: 1 }, leftPip: 1, rightPip: 3, isDouble: false, placedBySeat: 1, chainIndex: -2 },
  { tile: { id: '3-3', a: 3, b: 3 }, leftPip: 3, rightPip: 3, isDouble: true, placedBySeat: 0, chainIndex: -1 },
  { tile: { id: '6-6', a: 6, b: 6 }, leftPip: 6, rightPip: 6, isDouble: true, placedBySeat: 0, chainIndex: 0 },
  { tile: { id: '6-5', a: 6, b: 5 }, leftPip: 6, rightPip: 5, isDouble: false, placedBySeat: 1, chainIndex: 1 },
  { tile: { id: '5-2', a: 5, b: 2 }, leftPip: 5, rightPip: 2, isDouble: false, placedBySeat: 2, chainIndex: 2 },
  { tile: { id: '2-2', a: 2, b: 2 }, leftPip: 2, rightPip: 2, isDouble: true, placedBySeat: 3, chainIndex: 3 },
];

export default function DominoTable2D({
  gameState,
  match,
  activeSkin,
  activeTableTheme,
  previewTile,
  isPreviewSelected,
  isMyTurn,
  mySeatIndex,
  canDrawFromBoneyard,
  onSelectEnd,
  onDrawBoneyard,
}: DominoTable2DProps) {
  const theme = getTableThemeSpec(activeTableTheme);

  const layoutResult = useMemo(() => {
    if (!match || match.board.length === 0) {
      return { tiles: [], leftEnd: null, rightEnd: null };
    }
    return computeBoardLayoutWithEnds(match.board);
  }, [match]);

  const titleLayout = useMemo(() => computeBoardLayoutWithEnds(TITLE_SHOWCASE_BOARD), []);

  const usedSkinIds = useMemo(() => {
    const set = new Set<string>([activeSkin]);
    if (match) {
      for (const p of match.players) {
        if (p.activeSkin) set.add(p.activeSkin);
      }
    }
    return Array.from(set);
  }, [activeSkin, match]);

  const previewTargets = useMemo(() => {
    if (!match || !isMyTurn || !previewTile) {
      return { left: null as BoardEndPreview | null, right: null as BoardEndPreview | null, isFirstTile: false };
    }
    if (match.board.length === 0) {
      return {
        left: {
          x: 0,
          y: 0,
          width: previewTile.a === previewTile.b ? 1 : 2,
          height: previewTile.a === previewTile.b ? 2 : 1,
          orientation: previewTile.a === previewTile.b ? ('vertical' as const) : ('horizontal' as const),
          firstHalfPip: previewTile.a,
          secondHalfPip: previewTile.b,
        },
        right: null,
        isFirstTile: true,
      };
    }

    const validSides = getValidSides(previewTile, match.leftEnd, match.rightEnd, match.board.length);
    const leftPrev =
      validSides.includes('left') && layoutResult.leftEnd
        ? layoutResult.leftEnd.previewForTile(previewTile)
        : null;
    const rightPrev =
      validSides.includes('right') && layoutResult.rightEnd && match.leftEnd !== match.rightEnd
        ? layoutResult.rightEnd.previewForTile(previewTile)
        : validSides.includes('right') && !leftPrev && layoutResult.rightEnd
          ? layoutResult.rightEnd.previewForTile(previewTile)
          : null;

    return { left: leftPrev, right: rightPrev, isFirstTile: false };
  }, [match, isMyTurn, previewTile, layoutResult]);

  const latestTileId = useMemo(() => {
    if (!match || match.board.length === 0) return null;
    const lastAction = match.lastActionText || '';
    for (const placed of match.board) {
      const idToken = `[${placed.tile.a}|${placed.tile.b}]`;
      const revToken = `[${placed.tile.b}|${placed.tile.a}]`;
      if (lastAction.includes(idToken) || lastAction.includes(revToken)) {
        return `${placed.tile.id}_${placed.chainIndex}`;
      }
    }
    return null;
  }, [match]);

  const svgViewBox = useMemo(() => {
    const rects: Array<{ x: number; y: number; width: number; height: number }> = [
      ...layoutResult.tiles.map((t) => ({ x: t.x, y: t.y, width: t.width, height: t.height })),
    ];
    if (previewTargets.left) rects.push(previewTargets.left);
    if (previewTargets.right) rects.push(previewTargets.right);

    if (rects.length === 0) {
      return '-5.5 -3.4 11 6.8';
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const r of rects) {
      minX = Math.min(minX, r.x - r.width / 2);
      maxX = Math.max(maxX, r.x + r.width / 2);
      minY = Math.min(minY, r.y - r.height / 2);
      maxY = Math.max(maxY, r.y + r.height / 2);
    }

    const padX = 1.65;
    const padY = 1.45;
    minX -= padX;
    maxX += padX;
    minY -= padY;
    maxY += padY;

    const minWidth = 10.5;
    const minHeight = 5.6;
    const curW = maxX - minX;
    const curH = maxY - minY;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const finalW = Math.max(curW, minWidth);
    const finalH = Math.max(curH, minHeight);

    return `${(cx - finalW / 2).toFixed(3)} ${(cy - finalH / 2).toFixed(3)} ${finalW.toFixed(3)} ${finalH.toFixed(3)}`;
  }, [layoutResult, previewTargets]);

  const boneyardCount = match?.boneyardCount ?? match?.boneyard.length ?? 0;

  return (
    <div
      data-testid="domino-2d-viewport"
      className="fixed inset-0 w-full h-dvh overflow-hidden flex items-center justify-center p-1.5 sm:p-3 md:p-4"
      style={{ backgroundColor: '#080f0c' }}
    >
      {/* Outer Carved Wood Frame */}
      <div
        className="relative w-full h-full rounded-[20px] sm:rounded-[28px] p-2 sm:p-3.5 md:p-4 shadow-[inset_0_2px_22px_rgba(0,0,0,0.85),0_20px_50px_rgba(0,0,0,0.92)] overflow-hidden"
        style={{
          background: `linear-gradient(145deg, ${theme.woodColor} 0%, ${theme.woodColorDark} 100%)`,
          backgroundImage: 'url(/src/assets/images/mahogany_wood_tile_1796370590434.jpg)',
          backgroundBlendMode: theme.id === 'emerald_mahogany' ? 'multiply' : 'soft-light',
          backgroundSize: '360px 360px',
        }}
      >
        {/* Ornate Corner Brass Medallions */}
        <span className="hidden sm:block absolute top-1.5 left-1.5 w-3 h-3 rounded-full border border-black/40" style={{ backgroundColor: theme.trimColor }} />
        <span className="hidden sm:block absolute top-1.5 right-1.5 w-3 h-3 rounded-full border border-black/40" style={{ backgroundColor: theme.trimColor }} />
        <span className="hidden sm:block absolute bottom-1.5 left-1.5 w-3 h-3 rounded-full border border-black/40" style={{ backgroundColor: theme.trimColor }} />
        <span className="hidden sm:block absolute bottom-1.5 right-1.5 w-3 h-3 rounded-full border border-black/40" style={{ backgroundColor: theme.trimColor }} />

        {/* Brass Inlay Rail + Baize Felt Surface */}
        <div
          className="relative w-full h-full rounded-[14px] sm:rounded-[20px] border-[2px] sm:border-[3px] overflow-hidden shadow-[inset_0_0_70px_rgba(0,0,0,0.65)]"
          style={{
            borderColor: theme.trimColor,
            background: `radial-gradient(ellipse at 50% 45%, ${theme.feltColor} 0%, ${theme.feltColorEdge} 100%)`,
          }}
        >
          {/* Woven baize felt texture */}
          <div
            className="absolute inset-0 pointer-events-none opacity-35"
            style={{
              backgroundImage: 'url(/src/assets/images/baize_felt_tile_1796370590490.jpg)',
              backgroundSize: '320px 320px',
              mixBlendMode: 'overlay',
            }}
          />

          {/* Subtle Inner Double-Line Casino Felt Trim */}
          <div
            className="absolute inset-2.5 sm:inset-4 rounded-[12px] border pointer-events-none opacity-25"
            style={{ borderColor: theme.trimColor }}
          />

          {/* Center Club Medallion Watermark on Felt */}
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.06]"
          >
            <div
              className="w-48 h-48 sm:w-64 sm:h-64 rounded-full border-4 flex items-center justify-center font-display text-2xl sm:text-3xl font-bold tracking-widest uppercase text-center"
              style={{ borderColor: theme.trimColor, color: theme.trimColor }}
            >
              Dominó
              <br />
              Imperial
            </div>
          </div>

          {/* SCREEN 1: REALISTIC CLUB TABLETOP SHOWCASE (DESKTOP RIGHT HALF) */}
          {(gameState === 'title' || !match) && (
            <div className="hidden lg:flex absolute inset-0 items-center justify-end pointer-events-none pr-12">
              <div className="w-[52%] h-full flex flex-col items-center justify-center gap-4">
                <svg
                  viewBox="-6.5 -3.0 13 6.0"
                  className="w-full max-h-[60%] opacity-95"
                  preserveAspectRatio="xMidYMid meet"
                  aria-hidden="true"
                >
                  <SvgSkinDefs usedSkinIds={usedSkinIds} />
                  {/* Decorative Casino Chips Stack in Corner */}
                  <g transform="translate(-4.7, -1.9)">
                    <circle cx="0" cy="0" r="0.45" fill={theme.trimColor} stroke="#0a0f0d" strokeWidth="0.06" />
                    <circle cx="0" cy="0" r="0.3" fill="none" stroke="#0a0f0d" strokeDasharray="0.12 0.08" strokeWidth="0.05" />
                    <circle cx="0.65" cy="0.35" r="0.45" fill={theme.feltColor} stroke={theme.trimColor} strokeWidth="0.06" />
                    <circle cx="0.65" cy="0.35" r="0.28" fill={theme.trimColor} fillOpacity="0.6" />
                  </g>
                  {titleLayout.tiles.map((item) => (
                    <SvgDomino
                      key={`title-${item.tile.tile.id}`}
                      x={item.x}
                      y={item.y}
                      width={item.width}
                      height={item.height}
                      orientation={item.orientation}
                      firstHalfPip={item.firstHalfPip}
                      secondHalfPip={item.secondHalfPip}
                      skinId={activeSkin}
                    />
                  ))}
                </svg>
              </div>
            </div>
          )}

          {/* SCREEN 2: PLAYING 2D OVERHEAD DOMINO BOARD (ADAPTIVE ACROSS PHONE / TABLET / PC) */}
          {gameState !== 'title' && match && (
            <div className="absolute inset-x-[78px] sm:inset-x-44 lg:inset-x-56 top-28 sm:top-28 bottom-40 sm:bottom-44 flex items-center justify-center">
              <svg
                viewBox={svgViewBox}
                className="w-full h-full select-none"
                preserveAspectRatio="xMidYMid meet"
                data-testid="domino-board-svg"
              >
                <SvgSkinDefs usedSkinIds={usedSkinIds} />

                {match.board.length === 0 && !previewTargets.left && (
                  <g>
                    <rect
                      x={-1.15}
                      y={-0.65}
                      width={2.3}
                      height={1.3}
                      rx={0.12}
                      fill="rgba(13,24,21,0.35)"
                      stroke={theme.trimColor}
                      strokeOpacity={0.5}
                      strokeWidth={0.03}
                      strokeDasharray="0.14 0.08"
                    />
                    <text
                      x={0}
                      y={0.06}
                      textAnchor="middle"
                      fill="#f5efe6"
                      fillOpacity={0.7}
                      fontSize="0.26"
                      fontWeight="600"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      Mesa lista · Salida
                    </text>
                  </g>
                )}

                {layoutResult.tiles.map((item) => {
                  const ownerSkin = match.players[item.tile.placedBySeat]?.activeSkin || activeSkin;
                  const tileKey = `${item.tile.tile.id}_${item.tile.chainIndex}`;
                  return (
                    <SvgDomino
                      key={tileKey}
                      x={item.x}
                      y={item.y}
                      width={item.width}
                      height={item.height}
                      orientation={item.orientation}
                      firstHalfPip={item.firstHalfPip}
                      secondHalfPip={item.secondHalfPip}
                      skinId={ownerSkin}
                      isLatest={tileKey === latestTileId}
                      testId={`board-tile-${item.tile.tile.id}`}
                    />
                  );
                })}

                {isMyTurn && match.board.length > 0 && !previewTargets.left && !previewTargets.right && (
                  <>
                    {layoutResult.leftEnd && (() => {
                      const pos = getEndBadgeOffset(
                        layoutResult.leftEnd.dir,
                        layoutResult.leftEnd.edgeX,
                        layoutResult.leftEnd.edgeY,
                      );
                      return (
                        <g>
                          <circle
                            cx={pos.x}
                            cy={pos.y}
                            r={0.22}
                            fill="#0d1815"
                            stroke="#f4d06f"
                            strokeWidth={0.03}
                          />
                          <text
                            x={pos.x}
                            y={pos.y + 0.08}
                            textAnchor="middle"
                            fill="#f4d06f"
                            fontSize="0.23"
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {layoutResult.leftEnd.pip}
                          </text>
                        </g>
                      );
                    })()}
                    {layoutResult.rightEnd && (() => {
                      const pos = getEndBadgeOffset(
                        layoutResult.rightEnd.dir,
                        layoutResult.rightEnd.edgeX,
                        layoutResult.rightEnd.edgeY,
                      );
                      return (
                        <g>
                          <circle
                            cx={pos.x}
                            cy={pos.y}
                            r={0.22}
                            fill="#0d1815"
                            stroke="#f4d06f"
                            strokeWidth={0.03}
                          />
                          <text
                            x={pos.x}
                            y={pos.y + 0.08}
                            textAnchor="middle"
                            fill="#f4d06f"
                            fontSize="0.23"
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {layoutResult.rightEnd.pip}
                          </text>
                        </g>
                      );
                    })()}
                  </>
                )}

                {previewTargets.left && (
                  <SvgDomino
                    x={previewTargets.left.x}
                    y={previewTargets.left.y}
                    width={previewTargets.left.width}
                    height={previewTargets.left.height}
                    orientation={previewTargets.left.orientation}
                    firstHalfPip={previewTargets.left.firstHalfPip}
                    secondHalfPip={previewTargets.left.secondHalfPip}
                    skinId={activeSkin}
                    isGhost
                    isClickable={isPreviewSelected}
                    onClick={() => onSelectEnd('left')}
                    testId="place-left"
                  />
                )}
                {previewTargets.right && (
                  <SvgDomino
                    x={previewTargets.right.x}
                    y={previewTargets.right.y}
                    width={previewTargets.right.width}
                    height={previewTargets.right.height}
                    orientation={previewTargets.right.orientation}
                    firstHalfPip={previewTargets.right.firstHalfPip}
                    secondHalfPip={previewTargets.right.secondHalfPip}
                    skinId={activeSkin}
                    isGhost
                    isClickable={isPreviewSelected}
                    onClick={() => onSelectEnd('right')}
                    testId="place-right"
                  />
                )}
              </svg>
            </div>
          )}

          {/* 2D Boneyard / Pozo Stack Widget */}
          {gameState !== 'title' && match && boneyardCount > 0 && (
            <button
              type="button"
              data-testid="draw-btn"
              disabled={!canDrawFromBoneyard}
              onClick={onDrawBoneyard}
              className={`absolute top-24 sm:top-16 right-3 sm:right-5 z-10 flex items-center gap-2 px-3 py-1.5 sm:py-2 rounded-xl border text-xs font-semibold transition-all ${
                canDrawFromBoneyard
                  ? 'bg-[#d4af37] text-[#111513] border-[#fff2b2] shadow-[0_0_20px_rgba(244,208,111,0.45)] cursor-pointer hover:bg-[#e5c24f]'
                  : 'bg-[#0d1815]/88 text-[#d5cec2] border-white/15 cursor-default'
              }`}
            >
              <span className="inline-flex gap-0.5">
                <span className="w-2.5 h-4 rounded-xs bg-[#f5efe2] border border-[#19191b]/30" />
                <span className="w-2.5 h-4 rounded-xs bg-[#f5efe2] border border-[#19191b]/30 -ml-1.5" />
              </span>
              <span className="font-mono-num">
                Pozo: {boneyardCount}
                {canDrawFromBoneyard ? ' · Robar' : ''}
              </span>
            </button>
          )}

        </div>
      </div>
    </div>
  );
}

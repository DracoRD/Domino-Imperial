import { BoardSide, DominoTile } from '../game/dominoEngine';
import { getSkinSpec } from '../game/catalog';

interface DominoTileButtonProps {
  tile: DominoTile;
  skinId: string;
  playable: boolean;
  validSides?: BoardSide[];
  sameEnds?: boolean;
  boardEmpty?: boolean;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  onHoverChange?: (hovered: boolean) => void;
}

function getPipPositions(n: number): Array<[number, number]> {
  switch (n) {
    case 1:
      return [[50, 50]];
    case 2:
      return [[25, 25], [75, 75]];
    case 3:
      return [[25, 25], [50, 50], [75, 75]];
    case 4:
      return [[25, 25], [75, 25], [25, 75], [75, 75]];
    case 5:
      return [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]];
    case 6:
      return [[25, 22], [75, 22], [25, 50], [75, 50], [25, 78], [75, 78]];
    default:
      return [];
  }
}

function PipHalf({ value, pipColor }: { value: number; pipColor: string }) {
  const pips = getPipPositions(value);
  return (
    <svg viewBox="0 0 100 100" className="w-full h-1/2">
      {pips.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r={11.5} fill={pipColor} />
      ))}
    </svg>
  );
}

export default function DominoTileButton({
  tile,
  skinId,
  playable,
  validSides = [],
  sameEnds = false,
  boardEmpty = false,
  selected,
  disabled,
  onClick,
  onHoverChange,
}: DominoTileButtonProps) {
  const skin = getSkinSpec(skinId);

  let sideLabel: string | null = null;
  if (playable && !boardEmpty && validSides.length > 0) {
    if (validSides.length === 2 && !sameEnds) {
      sideLabel = 'I · D';
    } else if (validSides[0] === 'left') {
      sideLabel = 'IZQ';
    } else {
      sideLabel = 'DER';
    }
  }

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      onFocus={() => onHoverChange?.(true)}
      onBlur={() => onHoverChange?.(false)}
      disabled={disabled || !playable}
      aria-label={`Ficha ${tile.a}-${tile.b}${playable ? ', jugada válida' : ', no disponible'}`}
      data-testid={`hand-tile-${tile.id}`}
      data-playable={playable ? 'true' : 'false'}
      style={{
        background: `linear-gradient(155deg, ${skin.bodyColor} 0%, ${skin.bodyColorEnd} 100%)`,
        borderColor: selected ? '#f4d06f' : playable ? skin.accentColor : 'rgba(255,255,255,0.16)',
      }}
      className={`relative flex flex-col items-center justify-between w-[42px] h-[84px] sm:w-14 sm:h-28 md:w-[60px] md:h-[120px] rounded-lg border-2 p-0.5 sm:p-1 transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-[#f4d06f] ${
        selected
          ? '-translate-y-4 shadow-[0_10px_22px_rgba(244,208,111,0.45)] ring-2 ring-[#f4d06f]'
          : playable
            ? 'hover:-translate-y-3 cursor-pointer shadow-[0_8px_18px_rgba(0,0,0,0.48)]'
            : 'opacity-45 cursor-not-allowed translate-y-1'
      }`}
    >
      {sideLabel && (
        <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#0d1815] border border-[#d4af37]/70 text-[9px] font-mono-num font-bold text-[#f4d06f] leading-none whitespace-nowrap shadow">
          {sideLabel}
        </span>
      )}
      <PipHalf value={tile.a} pipColor={skin.pipColor} />
      <div className="relative w-full h-[2px] rounded-full shrink-0 flex items-center justify-center" style={{ backgroundColor: skin.accentColor }}>
        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: skin.accentColor }} />
      </div>
      <PipHalf value={tile.b} pipColor={skin.pipColor} />
    </button>
  );
}

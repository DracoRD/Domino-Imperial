export type SkinPattern =
  | 'classic'
  | 'obsidian'
  | 'jade'
  | 'carey'
  | 'ruby'
  | 'sapphire'
  | 'carbon';

export interface DominoSkinSpec {
  id: string;
  name: string;
  tierLabel: string;
  description: string;
  cost: number;
  bodyColor: string;
  bodyColorEnd: string;
  pipColor: string;
  accentColor: string;
  pattern: SkinPattern;
}

export interface TableThemeSpec {
  id: string;
  name: string;
  tierLabel: string;
  description: string;
  cost: number;
  feltColor: string;
  feltColorEdge: string;
  woodColor: string;
  woodColorDark: string;
  trimColor: string;
}

export const MATCH_TARGET_SCORES = [100, 200, 500] as const;

export const DOMINO_SKINS: DominoSkinSpec[] = [
  {
    id: 'ivory_classic',
    name: 'Marfil Clásico',
    tierLabel: 'Estándar',
    description: 'Acrílico marfil cálido con puntos ébano y remache central de latón.',
    cost: 0,
    bodyColor: '#f7f1e3',
    bodyColorEnd: '#e6decb',
    pipColor: '#19191b',
    accentColor: '#c9a23f',
    pattern: 'classic',
  },
  {
    id: 'obsidian_gold',
    name: 'Obsidiana Real 24K',
    tierLabel: 'Élite',
    description: 'Ónix negro espejo con incrustaciones en oro de 24 quilates y doble bisel.',
    cost: 1200,
    bodyColor: '#1d2029',
    bodyColorEnd: '#0d0f14',
    pipColor: '#f7d36a',
    accentColor: '#f0c75e',
    pattern: 'obsidian',
  },
  {
    id: 'jade_imperial',
    name: 'Jade Imperial',
    tierLabel: 'Lujo',
    description: 'Piedra jade esmeralda veteada con puntos nacarados y aro dorado.',
    cost: 2400,
    bodyColor: '#225e4a',
    bodyColorEnd: '#10372b',
    pipColor: '#fbf7eb',
    accentColor: '#e8c45e',
    pattern: 'jade',
  },
  {
    id: 'amber_carey',
    name: 'Ámbar Carey',
    tierLabel: 'Colección',
    description: 'Resina carey miel translúcida con vetas tostadas y puntos marfil.',
    cost: 3800,
    bodyColor: '#843b1a',
    bodyColorEnd: '#461c0a',
    pipColor: '#fff5e0',
    accentColor: '#eab471',
    pattern: 'carey',
  },
  {
    id: 'ruby_velvet',
    name: 'Rubí Corona Real',
    tierLabel: 'Maestro',
    description: 'Laca carmesí imperial con puntos champán y línea central platino.',
    cost: 5500,
    bodyColor: '#7a1626',
    bodyColorEnd: '#3b0811',
    pipColor: '#ffecc7',
    accentColor: '#e5cf9c',
    pattern: 'ruby',
  },
  {
    id: 'sapphire_diamond',
    name: 'Zafiro Diamante',
    tierLabel: 'Diamante',
    description: 'Zafiro azul noche metalizado con puntos diamante blanco brillante.',
    cost: 8000,
    bodyColor: '#173766',
    bodyColorEnd: '#0a1933',
    pipColor: '#e8f4ff',
    accentColor: '#98c8ff',
    pattern: 'sapphire',
  },
  {
    id: 'platinum_carbon',
    name: 'Carbono & Platino',
    tierLabel: 'Gran Maestro',
    description: 'Fibra de carbono tejida con barra de titanio y puntos platino luminosos.',
    cost: 12000,
    bodyColor: '#272b30',
    bodyColorEnd: '#121417',
    pipColor: '#5ef2d6',
    accentColor: '#cbd5e1',
    pattern: 'carbon',
  },
];

export const TABLE_THEMES: TableThemeSpec[] = [
  {
    id: 'emerald_mahogany',
    name: 'Esmeralda & Caoba',
    tierLabel: 'Clásica',
    description: 'Paño verde torneo con marco de caoba tallada y ribete de latón.',
    cost: 0,
    feltColor: '#154b38',
    feltColorEdge: '#0b2b20',
    woodColor: '#4c2415',
    woodColorDark: '#281109',
    trimColor: '#d4af37',
  },
  {
    id: 'royal_burgundy',
    name: 'Burdeos Montecarlo',
    tierLabel: 'Élite',
    description: 'Terciopelo carmesí de salón europeo con madera nogal y oro envejecido.',
    cost: 1800,
    feltColor: '#5c1723',
    feltColorEdge: '#2e0910',
    woodColor: '#361a14',
    woodColorDark: '#1b0b08',
    trimColor: '#ebc874',
  },
  {
    id: 'midnight_sapphire',
    name: 'Zafiro Nocturno',
    tierLabel: 'Lujo',
    description: 'Paño azul cobalto profundo con ébano pulido y filete platino.',
    cost: 3500,
    feltColor: '#153459',
    feltColorEdge: '#0a192e',
    woodColor: '#1f232b',
    woodColorDark: '#0e1014',
    trimColor: '#b7d4ff',
  },
  {
    id: 'imperial_black_gold',
    name: 'Salón Negro & Oro',
    tierLabel: 'Diamante',
    description: 'Tapete negro carbón de alta gala con doble incrustación en oro macizo.',
    cost: 6500,
    feltColor: '#171a1c',
    feltColorEdge: '#090b0c',
    woodColor: '#29221a',
    woodColorDark: '#120e0a',
    trimColor: '#f4d06f',
  },
  {
    id: 'havana_cognac',
    name: 'Habano Coñac VIP',
    tierLabel: 'Gran Maestro',
    description: 'Paño ámbar tabaco exclusivo del Caribe con roble ahumado y bronce.',
    cost: 9500,
    feltColor: '#4a3118',
    feltColorEdge: '#261709',
    woodColor: '#3d1f0e',
    woodColorDark: '#1d0d04',
    trimColor: '#e8b968',
  },
];

export function getSkinSpec(skinId: string): DominoSkinSpec {
  return DOMINO_SKINS.find((s) => s.id === skinId) ?? DOMINO_SKINS[0];
}

export function getTableThemeSpec(themeId: string): TableThemeSpec {
  return TABLE_THEMES.find((t) => t.id === themeId) ?? TABLE_THEMES[0];
}

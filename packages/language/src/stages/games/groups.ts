// Written for ArrHub. How some game release groups usually release, for the games name reading.

/** A game release group's habit, used only when the name says nothing about languages. */
export interface GameGroupHabit {
  /** As the parser gives the group, compared without case. */
  name: string;
  languages: readonly string[];
  /** A guess at how often the habit holds, kept modest. */
  confidence: number;
}

// Scene rules for PC games ask for a language word, such as GERMAN, on any release that isn't in
// English, and MULTi on one with several. So an untagged scene release is English. The rules are
// kept well by these groups.
const pcScene = [
  'CODEX',
  'PLAZA',
  'SKIDROW',
  'RELOADED',
  'RUNE',
  'TENOKE',
  'FLT',
  'DOGE',
  'Razor1911',
  'HOODLUM',
  'DARKSiDERS',
  'CPY',
  'PROPHET',
  'SiMPLEX',
  'TiNYiSO',
  'EMPRESS',
];

// Repackers and GOG rips keep the game's languages, which for a PC release nearly always include
// English, but they tag them less strictly than the scene.
const repackers = ['FitGirl', 'FitGirl Repack', 'DODI', 'DODI Repack', 'ElAmigos', 'KaOs', 'GOG'];

// Switch scene groups. A Japanese-only release should say JPN, but not every one does.
const switchScene = ['VENOM', 'BigBlueBox', 'SUXXORS', 'LaKaiSER'];

// Russian repackers ship the Russian translation beside the original English.
const russianRepackers = ['xatab', 'Chovka', 'Decepticon'];

export const gameGroupHabits: readonly GameGroupHabit[] = [
  ...pcScene.map((name) => ({ name, languages: ['en'], confidence: 0.85 })),
  ...repackers.map((name) => ({ name, languages: ['en'], confidence: 0.8 })),
  ...switchScene.map((name) => ({ name, languages: ['en'], confidence: 0.7 })),
  ...russianRepackers.map((name) => ({ name, languages: ['ru', 'en'], confidence: 0.75 })),
];

const byName = new Map(gameGroupHabits.map((habit) => [habit.name.toLowerCase(), habit]));

export const findGameGroup = (group: string | undefined): GameGroupHabit | undefined =>
  group === undefined ? undefined : byName.get(group.toLowerCase());

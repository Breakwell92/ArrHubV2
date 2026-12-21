import {
  type LanguageCode,
  LanguageCodeSchema,
  type LanguageMatch,
  type LanguageVerdict,
} from '@arrhub/contracts';

/*
 * A tool result is the JSON text (or a sentence) that the model was told, with ids in place of
 * names. These turn it into small cards. Nothing here is ever sent back: a card may show a name
 * the page looked up, but the conversation only gets what the user types.
 */

export interface TitleRef {
  titleId: string;
  mediaType?: string;
  status?: string;
  /** Only from the result itself, such as an anime's AniList name. */
  name?: string;
}

export interface ReleaseRef {
  id: string;
  name: string;
  picked: boolean;
  quality?: string;
  gb?: number;
  seeds?: number;
  match?: LanguageMatch;
  /** Enough of a verdict for the language badge. */
  verdict?: LanguageVerdict;
}

/** A film or series find_title found, as an opaque handle. Its name is only for the screen. */
export interface CandidateRef {
  handle: string;
  mediaType?: string;
  /** owned, wanted or new. */
  state?: string;
  titleId?: string;
}

/** An anime find_title found at AniList, whose name may come in the result. */
export interface AnimeRef {
  anilistId: string;
  name: string;
  year?: number;
  format?: string;
  state?: string;
}

export type ToolCard =
  | { type: 'titles'; titles: TitleRef[]; total?: number }
  | { type: 'found'; anime: AnimeRef[]; candidates: CandidateRef[]; notes: string[] }
  | { type: 'releases'; releases: ReleaseRef[] }
  | { type: 'grabbed'; name?: string }
  | { type: 'added'; title: TitleRef }
  | { type: 'text'; text: string };

export interface ToolView {
  card: ToolCard;
  /**
   * Any other candidate handles (`cand_…`) in the result, outside a `found` card. Shown as chips,
   * each with its name for the screen.
   */
  handles: string[];
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];

const languageCodes = (value: unknown): LanguageCode[] =>
  strings(value).flatMap((code) => {
    const parsed = LanguageCodeSchema.safeParse(code);
    return parsed.success ? [parsed.data] : [];
  });

const matches = new Set<string>(['match', 'fallback', 'no_match']);
const asMatch = (value: unknown): LanguageMatch | undefined =>
  typeof value === 'string' && matches.has(value) ? (value as LanguageMatch) : undefined;

/** A title in a result: the library's `get_library` items, or `{ titleId }` from elsewhere. */
const titleRef = (value: unknown): TitleRef | undefined => {
  if (!isObject(value)) return undefined;
  const titleId = text(value['titleId']) ?? text(value['id']);
  if (titleId === undefined) return undefined;
  const mediaType = text(value['type']) ?? text(value['mediaType']);
  const status = text(value['status']);
  const name = text(value['name']);
  return {
    titleId,
    ...(mediaType !== undefined && { mediaType }),
    ...(status !== undefined && { status }),
    ...(name !== undefined && { name }),
  };
};

/** search_releases' compact verdict, `{ audio, subs, conf, stage, why }`, as a verdict. */
const verdictOf = (value: unknown): LanguageVerdict | undefined => {
  if (!isObject(value)) return undefined;
  const confidence = number(value['conf']);
  if (confidence === undefined) return undefined;
  return {
    audioLanguages: languageCodes(value['audio']),
    subtitleLanguages: languageCodes(value['subs']),
    confidence,
    decidingStage: (text(value['stage']) ?? 'release_name') as LanguageVerdict['decidingStage'],
    reasons: strings(value['why']),
    signals: [],
    checkedAt: new Date(0).toISOString(),
  };
};

const releaseRef = (value: unknown, pickedId: string | undefined): ReleaseRef | undefined => {
  if (!isObject(value)) return undefined;
  const id = text(value['id']) ?? text(value['releaseId']);
  const name = text(value['name']);
  if (id === undefined || name === undefined) return undefined;
  const quality = text(value['quality']);
  const gb = number(value['gb']);
  const seeds = number(value['seeds']);
  const match = asMatch(value['match']) ?? asMatch(value['language']);
  const verdict = verdictOf(value['lang']);
  return {
    id,
    name,
    picked: id === pickedId,
    ...(quality !== undefined && { quality }),
    ...(gb !== undefined && { gb }),
    ...(seeds !== undefined && { seeds }),
    ...(match !== undefined && { match }),
    ...(verdict !== undefined && { verdict }),
  };
};

const handlePattern = /\bcand_[A-Za-z0-9_-]+/g;
const isHandle = (value: string) => /^cand_[A-Za-z0-9_-]+$/.test(value);

const candidateRef = (value: unknown): CandidateRef | undefined => {
  if (!isObject(value)) return undefined;
  const handle = text(value['handle']);
  if (handle === undefined || !isHandle(handle)) return undefined;
  const mediaType = text(value['mediaType']) ?? text(value['type']);
  const state = text(value['state']);
  const titleId = text(value['titleId']);
  return {
    handle,
    ...(mediaType !== undefined && { mediaType }),
    ...(state !== undefined && { state }),
    ...(titleId !== undefined && { titleId }),
  };
};

const animeRef = (value: unknown): AnimeRef | undefined => {
  if (!isObject(value)) return undefined;
  const anilistId = text(value['anilistId']) ?? text(value['id']);
  const name = text(value['name']);
  if (anilistId === undefined || name === undefined) return undefined;
  const year = number(value['year']);
  const format = text(value['format']);
  const state = text(value['state']);
  return {
    anilistId,
    name,
    ...(year !== undefined && { year }),
    ...(format !== undefined && { format }),
    ...(state !== undefined && { state }),
  };
};

const list = <T>(value: unknown, each: (one: unknown) => T | undefined): T[] =>
  Array.isArray(value) ? value.flatMap((one) => each(one) ?? []) : [];

const cardOf = (json: unknown, content: string): ToolCard => {
  if (!isObject(json)) return { type: 'text', text: content };

  // find_title: anime by name, films and series as handles.
  if (Array.isArray(json['candidates']) || Array.isArray(json['anime'])) {
    const candidates = list(json['candidates'], candidateRef);
    const anime = list(json['anime'], animeRef);
    if (candidates.length > 0 || anime.length > 0 || json['candidates'] !== undefined) {
      return { type: 'found', anime, candidates, notes: strings(json['notes']) };
    }
  }

  const releaseList = json['shortlist'] ?? json['releases'];
  if (Array.isArray(releaseList)) {
    const pick = json['pick'];
    const pickedId = isObject(pick) ? (text(pick['id']) ?? text(pick['releaseId'])) : undefined;
    const releases = list(releaseList, (one) => releaseRef(one, pickedId));
    if (releases.length > 0 || releaseList.length === 0) return { type: 'releases', releases };
  }

  if (json['grabbed'] === true) {
    const name = text(json['name']);
    return { type: 'grabbed', ...(name !== undefined && { name }) };
  }

  if (json['added'] === true) {
    const title = titleRef(json);
    if (title) return { type: 'added', title };
  }

  const titleList = json['items'] ?? json['titles'];
  if (Array.isArray(titleList)) {
    const titles = list(titleList, titleRef);
    const total = number(json['total']);
    if (titles.length > 0 || titleList.length === 0) {
      return { type: 'titles', titles, ...(total !== undefined && { total }) };
    }
  }

  return { type: 'text', text: content };
};

/** The card for one tool result. A result that isn't JSON, such as a refusal, is its text. */
export const toolView = (content: string): ToolView => {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    json = undefined;
  }
  const card = cardOf(json, content);
  const shown = new Set(card.type === 'found' ? card.candidates.map(({ handle }) => handle) : []);
  const handles = [...new Set(content.match(handlePattern) ?? [])].filter(
    (handle) => !shown.has(handle),
  );
  return { card, handles };
};

/** The tools' names, as the panel says them while they run. */
export const toolLabels: Record<string, string> = {
  search_releases: 'Searching for releases',
  grab_release: 'Grabbing a release',
  get_library: 'Looking at your library',
  get_queue: 'Looking at the queue',
  get_status: 'Checking the server',
  add_title: 'Adding a title',
  explain_release: 'Looking into a release',
  report_wrong: 'Reporting a wrong language',
  find_title: 'Finding a title',
  suggest_titles: 'Finding titles to suggest',
};

export const toolLabel = (tool: string): string => toolLabels[tool] ?? `Using ${tool}`;

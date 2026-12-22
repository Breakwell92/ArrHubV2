import type {
  MemberId,
  AttentionEntry,
  AttentionKind,
  ImportResult,
  PushAlert,
  PushMessage,
  Title,
  TitleRequest,
  TitleId,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';

export interface Alert {
  kind: PushAlert;
  /** The one member it is for. Without this, it is for admins. */
  to?: MemberId;
  message: PushMessage;
}

/** What each kind asks, in a few words. Kinds left out are not worth a phone's attention. */
const kindTexts: Partial<Record<AttentionKind, string>> = {
  low_confidence: 'Not sure of the language. Choose what to do.',
  failed_check: 'The download failed the language check.',
  ai_unreachable: "The AI model didn't answer, so the choice is yours.",
  nothing_meets_requirements: 'No release meets the requirements. Choose what to do.',
  approval_required: 'A release is waiting for your approval.',
  vpn_check_failed: 'The VPN check failed, so nothing was sent.',
  indexer_failing: 'An indexer is failing.',
  disk_space_low: 'Disk space is low.',
  media_folder_missing: 'A library folder is missing.',
  hard_links_unavailable: 'Downloads are copied instead of hard-linked.',
  // Not library_mismatch: a scan of an old library can find hundreds, and no download waits.
};

export const isWorthAlert = (kind: AttentionKind): boolean => kindTexts[kind] !== undefined;

/**
 * What a notification calls a title. A game goes by its release's name: a notification passes
 * through another company's push service and stays on the phone, and IGDB's terms rule out both
 * sharing its data and keeping it past a day.
 */
const nameOf = (title: Title, releaseName: string | undefined): string =>
  title.mediaType === 'game' ? (releaseName ?? 'A game') : title.title;

const screenOf = ({ id, mediaType }: Title): string => {
  if (mediaType === 'game') return `/games/${id}`;
  if (mediaType === 'music') return `/music/albums/${id}`;
  return `/library/${id}`;
};

const releaseNameOf = (database: Database, result: ImportResult): string | undefined => {
  const grab = result.grabId && database.grabs.get(result.grabId);
  return grab && database.releases.get(grab.releaseId)?.releaseName;
};

const readyText = (database: Database, title: Title, results: readonly ImportResult[]): string => {
  if (title.mediaType === 'music') return 'Ready to listen to';
  if (title.mediaType === 'game') return 'In your library';
  const ids = new Set(
    results.flatMap(({ files }) =>
      files.flatMap(
        ({ destinationPath }) => database.files.findByPath(destinationPath)?.episodeIds ?? [],
      ),
    ),
  );
  const [first] = ids;
  const episode = first && database.episodes.get(first);
  if (ids.size > 1) return `${String(ids.size)} episodes are ready to watch`;
  if (!episode) return 'Ready to watch';
  const { seasonNumber, episodeNumber } = episode;
  return seasonNumber === 0
    ? `Special ${String(episodeNumber)} is ready to watch`
    : `Season ${String(seasonNumber)} episode ${String(episodeNumber)} is ready to watch`;
};

/** More titles than this at once become one notification. */
const mostAtOnce = 3;

/** One notification for each title that finished, or one for all when there are many. */
export const finishedAlerts = (database: Database, results: readonly ImportResult[]): Alert[] => {
  const byTitle = new Map<TitleId, ImportResult[]>();
  for (const result of results) {
    byTitle.set(result.titleId, [...(byTitle.get(result.titleId) ?? []), result]);
  }
  const titles = [...byTitle].flatMap(([titleId, own]) => {
    const title = database.titles.get(titleId);
    return title ? [{ title, own }] : [];
  });
  const kind = 'download_finished';
  if (titles.length > mostAtOnce) {
    const title = `${String(titles.length)} downloads finished`;
    return [
      {
        kind,
        message: { title, body: 'They are in your library', tag: 'finished', path: '/queue' },
      },
    ];
  }
  return titles.map(({ title, own }) => ({
    kind,
    message: {
      title: nameOf(title, own[0] && releaseNameOf(database, own[0])),
      body: readyText(database, title, own),
      tag: `title:${title.id}`,
      path: screenOf(title),
    },
  }));
};

/** The same for each member, about only the titles they asked for. */
export const finishedAlertsForAskers = (
  database: Database,
  results: readonly ImportResult[],
): Alert[] => {
  const byMember = new Map<MemberId, ImportResult[]>();
  for (const result of results) {
    for (const memberId of database.titleRequests.askersOf(result.titleId)) {
      byMember.set(memberId, [...(byMember.get(memberId) ?? []), result]);
    }
  }
  return [...byMember].flatMap(([to, own]) =>
    finishedAlerts(database, own).map((alert) => ({ ...alert, to })),
  );
};

/** Tells admins what was asked for, and members what the answer was. */
export const requestAlerts = (requests: readonly TitleRequest[]): Alert[] => {
  const kind = 'request';
  const path = '/requests';
  const waiting = requests.filter(({ status }) => status === 'waiting');
  const [first] = waiting;
  const forAdmins: Alert[] = !first
    ? []
    : waiting.length === 1
      ? [
          {
            kind,
            message: {
              title: `${first.member.name} asks for ${first.title}`,
              body: 'Say yes or no.',
              tag: `request:${first.id}`,
              path,
            },
          },
        ]
      : [
          {
            kind,
            message: {
              title: `${String(waiting.length)} new requests`,
              body: `${first.title}, and more`,
              tag: 'requests',
              path,
            },
          },
        ];
  const answers = requests
    .filter(({ status }) => status !== 'waiting')
    .map(({ id, title, status, member }): Alert => ({
      kind,
      to: member.id,
      message: {
        title,
        body:
          status === 'approved'
            ? "Your request was approved. You'll hear when it is ready."
            : 'Your request was declined.',
        tag: `request:${id}`,
        path,
      },
    }));
  return [...forAdmins, ...answers];
};

const failedMessage = (database: Database, result: ImportResult): PushMessage | undefined => {
  const title = database.titles.get(result.titleId);
  return (
    title && {
      title: nameOf(title, releaseNameOf(database, result)),
      body: "It downloaded, but couldn't be added to your library.",
      tag: `import:${result.downloadItemId}`,
      path: '/queue',
    }
  );
};

const itemMessage = (database: Database, item: AttentionEntry): PushMessage => {
  const title = item.titleId && database.titles.get(item.titleId);
  const releaseId = item.releaseId ?? item.offers[0]?.releaseId;
  const releaseName = releaseId && database.releases.get(releaseId)?.releaseName;
  const text = kindTexts[item.kind] ?? 'Something needs your attention.';
  return {
    title: title ? nameOf(title, releaseName) : 'ArrHub needs your attention',
    // An item about the server says which disk or indexer. One about a title can name a game.
    body: title ? text : item.message,
    tag: `attention:${item.id}`,
    path: '/attention',
  };
};

/** One notification for what needs a choice: about the one thing, or how many there are. */
export const attentionAlerts = (
  database: Database,
  items: readonly AttentionEntry[],
  failed: readonly ImportResult[],
): Alert[] => {
  const messages = [
    ...items.map((item) => itemMessage(database, item)),
    ...failed.flatMap((result) => failedMessage(database, result) ?? []),
  ];
  const [only] = messages;
  if (!only) return [];
  const kind = 'needs_attention';
  if (messages.length === 1) return [{ kind, message: only }];
  return [
    {
      kind,
      message: {
        title: `${String(messages.length)} things need your attention`,
        body: only.title === 'ArrHub needs your attention' ? only.body : `${only.title}, and more`,
        tag: 'attention',
        path: items.length > 0 ? '/attention' : '/queue',
      },
    },
  ];
};

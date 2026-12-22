import type { FileLinks, MediaFileId, TitleId } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import { isExpired } from '@/features/downloads/links';
import type { QueueTrack } from './tracks';

/** An album being played. */
export interface PlayerQueue {
  titleId: TitleId;
  album: string;
  coverUrl?: string | undefined;
  tracks: QueueTrack[];
  /** Asks for new links, as they stop working after a few hours. */
  loadLinks: () => Promise<FileLinks[]>;
}

/** "Previous" goes back to the start of a track that has played for longer than this. */
const restartAfterSeconds = 3;

/**
 * The music player. It holds the sound itself, so an album plays on from screen to screen, and
 * with the phone locked. `PlayerBar` shows it.
 */
export const useMusicPlayer = defineStore('music-player', () => {
  const queue = shallowRef<PlayerQueue>();
  const index = shallowRef(0);
  const playing = shallowRef(false);
  const position = shallowRef(0);
  const measured = shallowRef<number>();
  const error = shallowRef<string>();

  const track = computed(() => queue.value?.tracks[index.value]);
  const duration = computed(() => measured.value ?? track.value?.lengthSeconds ?? 0);
  const hasNext = computed(() => index.value + 1 < (queue.value?.tracks.length ?? 0));

  let links = new Map<MediaFileId, FileLinks>();
  let audio: HTMLAudioElement | undefined;
  // Each start counts up, so an answer that comes after another track was chosen is dropped.
  let turn = 0;
  let resumeAt = 0;

  const fail = (message: string) => {
    playing.value = false;
    error.value = message;
  };

  const element = () => {
    if (audio) return audio;
    const created = new Audio();
    created.preload = 'auto';
    created.addEventListener('play', () => (playing.value = true));
    created.addEventListener('pause', () => (playing.value = false));
    created.addEventListener('timeupdate', () => {
      // Until it has gone back to where it was, the position is that place and not the start.
      if (resumeAt === 0) position.value = created.currentTime;
    });
    created.addEventListener('loadedmetadata', () => {
      measured.value = Number.isFinite(created.duration) ? created.duration : undefined;
      if (resumeAt > 0) created.currentTime = resumeAt;
      resumeAt = 0;
      showPosition();
    });
    created.addEventListener('seeked', showPosition);
    created.addEventListener('ended', () => {
      if (hasNext.value) void start(index.value + 1);
    });
    created.addEventListener('error', () => {
      const link = track.value && links.get(track.value.fileId);
      if (!created.hasAttribute('src') || !link) return;
      // Left paused until its link ran out. Carry on from the same place with a new one.
      if (isExpired(link)) void start(index.value, position.value);
      else fail("This track couldn't be played here");
    });
    // A film or a trailer starting takes over from the music.
    document.addEventListener(
      'play',
      () => {
        created.pause();
      },
      true,
    );
    audio = created;
    return created;
  };

  const start = async (next: number, at = 0) => {
    const current = queue.value;
    const chosen = current?.tracks[next];
    if (!current || !chosen) return;
    const mine = (turn += 1);
    index.value = next;
    position.value = at;
    measured.value = undefined;
    error.value = undefined;
    showTrack();
    let link = links.get(chosen.fileId);
    if (!link || isExpired(link)) {
      playing.value = false;
      element().pause();
      try {
        const loaded = await current.loadLinks();
        if (mine !== turn) return;
        links = new Map(loaded.map((one) => [one.id, one]));
      } catch (reason) {
        if (mine === turn) {
          fail(reason instanceof Error ? reason.message : 'The server could not be reached');
        }
        return;
      }
      link = links.get(chosen.fileId);
      if (!link) {
        fail('This track is no longer in the library');
        return;
      }
    }
    const sound = element();
    resumeAt = at;
    sound.src = link.streamUrl;
    resume();
  };

  const resume = () => {
    const mine = turn;
    // A refusal by the browser leaves it paused, and pressing play works then. What can't be
    // played also sends `error`, which says so.
    element()
      .play()
      .catch(() => {
        if (mine === turn) playing.value = false;
      });
  };

  /** Plays an album from one of its tracks. `known` are links that were asked for already. */
  const play = (next: PlayerQueue, fileId: MediaFileId, known: readonly FileLinks[] = []) => {
    queue.value = next;
    links = new Map(known.map((link) => [link.id, link]));
    void start(
      Math.max(
        0,
        next.tracks.findIndex((one) => one.fileId === fileId),
      ),
    );
  };

  const toggle = () => {
    if (playing.value) element().pause();
    else if (error.value !== undefined || !element().hasAttribute('src')) {
      void start(index.value, position.value);
    } else {
      const link = track.value && links.get(track.value.fileId);
      if (link && isExpired(link)) void start(index.value, position.value);
      else resume();
    }
  };

  const next = () => {
    if (hasNext.value) void start(index.value + 1);
  };

  const previous = () => {
    if (index.value > 0 && position.value <= restartAfterSeconds) void start(index.value - 1);
    else seek(0);
  };

  const seek = (seconds: number) => {
    position.value = seconds;
    if (resumeAt > 0) resumeAt = seconds;
    else element().currentTime = seconds;
  };

  /** Stops, and puts the player away. */
  const close = () => {
    turn += 1;
    queue.value = undefined;
    index.value = 0;
    playing.value = false;
    position.value = 0;
    measured.value = undefined;
    error.value = undefined;
    links = new Map();
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      // Drops the connection.
      audio.load();
    }
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
  };

  /** The lock screen, headphone buttons and a keyboard's media keys. Not every browser has it. */
  const showTrack = () => {
    if (!('mediaSession' in navigator) || !queue.value || !track.value) return;
    const { album, coverUrl } = queue.value;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.value.name,
      artist: track.value.artist ?? '',
      album,
      ...(coverUrl && { artwork: [{ src: new URL(coverUrl, location.href).href }] }),
    });
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', toggle],
      ['pause', toggle],
      ['nexttrack', next],
      ['previoustrack', previous],
      [
        'seekto',
        ({ seekTime = 0 }) => {
          seek(seekTime);
        },
      ],
    ];
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // This browser doesn't know the action.
      }
    }
  };

  const showPosition = () => {
    if (!('mediaSession' in navigator) || !audio || !(duration.value > 0)) return;
    navigator.mediaSession.setPositionState({
      duration: duration.value,
      position: Math.min(audio.currentTime, duration.value),
    });
  };

  return {
    queue,
    index,
    track,
    playing,
    position,
    duration,
    error,
    hasNext,
    play,
    toggle,
    next,
    previous,
    seek,
    close,
  };
});

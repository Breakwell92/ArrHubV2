/**
 * Reads what `ffmpeg -progress pipe:1` prints: blocks of `key=value` lines, each ending with
 * `progress=continue`, and `progress=end` at the last. Gives how far it has got, from 0 to 1,
 * against the running time. Text may arrive split anywhere, so a part line waits for the rest.
 */
export const createProgressParser = (
  durationSeconds: number,
  onProgress: (fraction: number) => void,
): ((text: string) => void) => {
  let pending = '';
  let last = -1;
  const report = (fraction: number) => {
    const clamped = Math.min(1, Math.max(0, fraction));
    if (clamped === last) return;
    last = clamped;
    onProgress(clamped);
  };
  const read = (line: string) => {
    const [key, value = ''] = line.trim().split('=', 2);
    if (key === 'progress' && value === 'end') {
      report(1);
      return;
    }
    // out_time_ms is in microseconds too, in spite of its name. Older builds have only it.
    if ((key === 'out_time_us' || key === 'out_time_ms') && durationSeconds > 0) {
      const microseconds = Number(value);
      // N/A until the first frame is out, and negative at the very start.
      if (Number.isFinite(microseconds) && value !== '') {
        // 1 only once ffmpeg says it has ended: the last moments still have to be written.
        report(Math.min(0.999, microseconds / 1_000_000 / durationSeconds));
      }
    }
  };
  return (text) => {
    const lines = (pending + text).split(/\r?\n/);
    pending = lines.pop() ?? '';
    for (const line of lines) read(line);
  };
};

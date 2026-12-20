// pino-roll has no types of its own. These are the options used here.
declare module 'pino-roll' {
  import type { EventEmitter } from 'node:events';

  interface RollingFile extends EventEmitter {
    write(line: string): boolean;
    flushSync(): void;
    end(): void;
  }

  export default function roll(options: {
    file: string;
    extension: string;
    size: string;
    limit: { count: number; removeOtherLogFiles: boolean };
    mkdir: boolean;
  }): Promise<RollingFile>;
}

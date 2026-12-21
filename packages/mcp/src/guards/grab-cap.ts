/**
 * The daily cap on grabs through MCP, so a model stuck in a loop can't fill the disk. The cap is
 * the `dailyGrabCap` MCP setting; this counts what was used.
 *
 * The count is kept in memory, so a restart starts it again, which errs towards more grabs after
 * a restart but never more than the cap between two. It is per MCP token, and as there is only
 * ever one MCP token, that is one count for all of MCP. A day is the server's calendar day.
 */
export class GrabCap {
  readonly #now: () => Date;
  #day = '';
  #used = 0;

  constructor(now: () => Date = () => new Date()) {
    this.#now = now;
  }

  #today(): string {
    const now = this.#now();
    return `${String(now.getFullYear())}-${String(now.getMonth() + 1)}-${String(now.getDate())}`;
  }

  #roll(): string {
    const today = this.#today();
    if (today !== this.#day) {
      this.#day = today;
      this.#used = 0;
    }
    return today;
  }

  /** Grabs made today. */
  used(): number {
    this.#roll();
    return this.#used;
  }

  /** Grabs still allowed today under `cap`. */
  left(cap: number): number {
    return Math.max(0, cap - this.used());
  }

  /**
   * Takes one of today's grabs, before the grab starts, so two at once can't both take the last.
   * Answers undefined when none is left, else a function that gives it back if the grab fails.
   */
  take(cap: number): (() => void) | undefined {
    const day = this.#roll();
    if (this.#used >= cap) return undefined;
    this.#used += 1;
    let given = false;
    return () => {
      if (given || this.#day !== day) return;
      given = true;
      this.#used = Math.max(0, this.#used - 1);
    };
  }
}

/** The one count of the server, shared by every MCP request. */
export const mcpGrabCap = new GrabCap();

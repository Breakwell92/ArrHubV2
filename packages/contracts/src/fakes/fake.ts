import type { CallOptions } from '../plugins/index.js';

export interface FakeCall<Method extends string> {
  method: Method;
  /** The arguments, without the call options. */
  args: readonly unknown[];
}

/** Records every call, and lets a test make any method fail. */
export abstract class Fake<Method extends string> {
  readonly calls: FakeCall<Method>[] = [];
  readonly #failures = new Map<Method, Error>();

  /** Makes every later call to `method` reject with `error`, until `recover`. */
  fail(method: Method, error: Error): void {
    this.#failures.set(method, error);
  }

  recover(method: Method): void {
    this.#failures.delete(method);
  }

  protected respond<T>(
    method: Method,
    args: readonly unknown[],
    options: CallOptions | undefined,
    result: () => T,
  ): Promise<T> {
    this.calls.push({ method, args });
    // A throw in here becomes a rejection.
    return new Promise((resolve) => {
      options?.signal?.throwIfAborted();
      const failure = this.#failures.get(method);
      if (failure) throw failure;
      resolve(result());
    });
  }
}

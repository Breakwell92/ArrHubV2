import type {
  AiClient,
  AiCompletion,
  AiReachable,
  AiRequest,
  AiStatus,
  CallOptions,
} from '../plugins/index.js';
import { Fake } from './fake.js';

const using: AiReachable = { reachable: true, endpoint: 'local', model: 'fake-model' };

/** Out of reach until it has an `answer`, so a bare one stands for having no AI. */
export class FakeAiClient extends Fake<'complete' | 'getStatus'> implements AiClient {
  /** Gives the raw answer to a request. One that fails the request's schema counts as no answer. */
  answer: ((request: AiRequest<unknown>) => unknown) | undefined;

  constructor(answer?: (request: AiRequest<unknown>) => unknown) {
    super();
    this.answer = answer;
  }

  complete<T>(request: AiRequest<T>, options?: CallOptions): Promise<AiCompletion<T>> {
    return this.respond('complete', [request], options, () => {
      if (!this.answer) return { reachable: false, reason: 'no AI is set up' };
      const parsed = request.schema.safeParse(this.answer(request));
      return parsed.success
        ? { ...using, value: parsed.data }
        : { reachable: false, reason: 'the answer did not match the schema' };
    });
  }

  getStatus(options?: CallOptions): Promise<AiStatus> {
    return this.respond('getStatus', [], options, () =>
      this.answer ? using : { reachable: false, reason: 'no AI is set up' },
    );
  }
}

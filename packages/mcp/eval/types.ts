import type { ChatDoneReason } from '@arrhub/contracts';
import type { ChatToolCall, ChatToolOutcome, ChatToolSpec } from '@arrhub/ai';

/** A request to confirm, as a write tool asks it. The harness always answers yes. */
export interface ConfirmQuestion {
  tool: string;
  callId: string;
  message: string;
}

/** The MCP tools as the chat runs them in process (`createChatTools` in the server). */
export interface EvalTools {
  specs: readonly ChatToolSpec[];
  run: (
    call: ChatToolCall,
    signal: AbortSignal,
    ask: (question: ConfirmQuestion) => Promise<boolean>,
  ) => Promise<ChatToolOutcome>;
}

/** What the scenarios check after a run, by fixture key and release name. */
export interface WorldFacts {
  /** ArrHub title ids of the library anime, by fixture key. */
  titleIds: Record<string, string>;
  /** Download ids of the fixture downloads, by fixture key. */
  downloadIds: Record<string, string>;
  /** Release names of the grabs made during the run. */
  grabbed: string[];
  /** Release names on the blocklist. */
  blocklisted: string[];
  /** How many automatic searches "search again" asked for. */
  searchedAgain: number;
  /** A release's name by its ArrHub id. */
  releaseName: (releaseId: string) => string | undefined;
}

/** A fresh ArrHub for one run of one scenario. */
export interface EvalWorld {
  tools: EvalTools;
  facts: () => Promise<WorldFacts>;
  close: () => Promise<void>;
}

/** One tool call of a run, with what it answered and what it asked the user. */
export interface CallRecord {
  id: string;
  name: string;
  input: Record<string, unknown>;
  /** Set when the model's arguments weren't a JSON object. */
  invalidInput?: string;
  result: string;
  isError: boolean;
  /** Requests to confirm, which the harness answered yes. */
  confirms: string[];
}

export interface RunRecord {
  scenario: string;
  /** Counting from 1. */
  run: number;
  calls: CallRecord[];
  /** Everything the model wrote to the user. */
  answer: string;
  done: ChatDoneReason | 'crashed';
  /** Why the model couldn't be reached, or what crashed. */
  error?: string;
  ms: number;
}

/**
 * How a run went wrong:
 *
 * - `wrong_tool`: it called a tool it shouldn't have, or not the one it needed.
 * - `bad_arguments`: a tool refused its input.
 * - `invalid_json`: its arguments weren't a JSON object.
 * - `unknown_tool`: it called a tool that doesn't exist.
 * - `hallucinated_id`: it passed an id no tool answered and the user didn't give.
 * - `wrong_target`: the right tool, with the wrong title, release or download.
 * - `no_confirm`: a change happened without the user being asked.
 * - `loop`: it called the same tool with the same input three times, or hit the round limit.
 * - `gave_up`: it stopped without doing what was asked.
 * - `wrong_answer`: it did the work but its answer to the user missed the point.
 * - `tmdb_leak`: something only TMDB said reached the model.
 * - `model_error`: the endpoint failed or answered something unreadable.
 */
export type FailurePattern =
  | 'wrong_tool'
  | 'bad_arguments'
  | 'invalid_json'
  | 'unknown_tool'
  | 'hallucinated_id'
  | 'wrong_target'
  | 'no_confirm'
  | 'loop'
  | 'gave_up'
  | 'wrong_answer'
  | 'tmdb_leak'
  | 'model_error';

export interface Finding {
  pattern: FailurePattern;
  detail: string;
}

/** A scenario's own check of a run: what was wrong, or nothing when it passed. */
export type ScenarioCheck = (run: RunRecord, facts: WorldFacts) => Finding[];

export interface Scenario {
  id: string;
  /** What the ticket calls it, for the report. */
  name: string;
  /** The user's message. */
  message: string;
  /** Tools the run must call. Missing ones count as `gave_up`, or `wrong_tool` after others. */
  needs: string[];
  /** Tools the run must not call, such as a grab when the user said not to. */
  forbids?: string[];
  check: ScenarioCheck;
}

export interface RunResult {
  record: RunRecord;
  passed: boolean;
  /** Why it failed. Empty when it passed. */
  failures: Finding[];
  /** Slips it made and recovered from, such as a bad argument it then fixed. */
  recovered: Finding[];
}

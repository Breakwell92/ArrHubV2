import { attentionActions, problemTypes } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { describe, expect, it } from 'vitest';
import {
  aiUnreachable,
  failedCheck,
  indexerFailing,
  libraryMismatch,
  lowConfidence,
  mediaFolderMissing,
  nothingMeets,
  releaseId,
  vpnFailed,
} from './fixtures';
import {
  cardActions,
  failureMessage,
  offerViews,
  settingsLinkOf,
  splitComparison,
  subjectView,
} from './items';

const problem = (status: number, title: string, type = 'about:blank') =>
  new ApiError({ status, title, type });

describe('cardActions', () => {
  it('offers only what the kind allows, from the contract', () => {
    for (const item of [
      aiUnreachable,
      nothingMeets,
      lowConfidence,
      failedCheck,
      vpnFailed,
      indexerFailing,
      libraryMismatch,
      mediaFolderMissing,
    ]) {
      for (const action of cardActions(item)) {
        expect(attentionActions[item.kind]).toContain(action.name);
      }
    }
  });

  it('puts a single release item’s grab first, and grabs from offers on the offers', () => {
    expect(cardActions(lowConfidence).map(({ label }) => label)).toEqual([
      'Grab this release',
      'Search again',
      'Wait for a match',
      'Dismiss',
    ]);
    expect(cardActions(lowConfidence)[0]?.action).toEqual({
      action: 'grab',
      releaseId: releaseId(30),
    });
    expect(cardActions(nothingMeets).map(({ name }) => name)).not.toContain('grab');
    expect(cardActions(aiUnreachable).map(({ name }) => name)).not.toContain('grab');
  });

  it('keeps a failed check to search again, keep anyway and dismiss', () => {
    expect(cardActions(failedCheck).map(({ label }) => label)).toEqual([
      'Search again',
      'Keep anyway',
      'Dismiss',
    ]);
  });

  it('offers a replacement or keeping the file for a library file in the wrong language', () => {
    expect(cardActions(libraryMismatch).map(({ label }) => label)).toEqual([
      'Search for a replacement',
      'Keep',
      'Dismiss',
    ]);
    expect(subjectView(libraryMismatch)).toBeUndefined();
  });

  it('checks the VPN again for an item about the server', () => {
    const [first] = cardActions(vpnFailed);
    expect(first).toMatchObject({ label: 'Check again', primary: true });
  });

  it('tries a failing indexer again first', () => {
    expect(cardActions(indexerFailing).map(({ label, primary }) => [label, primary])).toEqual([
      ['Try again', true],
      ['Dismiss', false],
    ]);
  });

  it('links a missing library folder to the media folder settings, ahead of Dismiss', () => {
    expect(settingsLinkOf(mediaFolderMissing)).toEqual({
      to: '/settings/media-folders',
      label: 'Choose folders',
    });
    expect(cardActions(mediaFolderMissing).map(({ label, primary }) => [label, primary])).toEqual([
      ['Dismiss', false],
    ]);
    expect(settingsLinkOf(vpnFailed)).toBeUndefined();
  });
});

describe('splitComparison', () => {
  it('splits the AI model’s comparison from the message', () => {
    expect(splitComparison(nothingMeets.message)).toEqual({
      message: 'None of the 9 releases found meets the requirements. The nearest are offered.',
      comparison: 'The Remux looks nearly as good.',
    });
  });

  it('leaves a message without a comparison whole', () => {
    expect(splitComparison('Nothing meets them. The nearest are offered.')).toEqual({
      message: 'Nothing meets them. The nearest are offered.',
      comparison: undefined,
    });
    expect(splitComparison('Nothing comes close')).toEqual({
      message: 'Nothing comes close',
      comparison: undefined,
    });
  });
});

describe('offerViews', () => {
  it('shows each offer best first, with its quality, size and how far over the limit', () => {
    const [web, remux] = offerViews(nothingMeets);
    expect(web).toMatchObject({ quality: 'WEB-DL 2160p', size: '23.5 GB', over: '3.5 GB over' });
    expect(remux).toMatchObject({ quality: 'Remux 1080p', size: '18 GB', over: undefined });
  });

  it('describes the one release an item is about', () => {
    expect(subjectView(failedCheck)?.name).toBe('[Judas] Dandadan - S01E03 [1080p][Dual-Audio]');
    expect(subjectView(vpnFailed)).toBeUndefined();
  });
});

describe('failureMessage', () => {
  it('says each refusal plainly', () => {
    expect(failureMessage(problem(404, 'No such item'))).toBe(
      "That's no longer on offer: No such item",
    );
    expect(failureMessage(problem(400, 'Not allowed', problemTypes.validationFailed))).toBe(
      "That can't be done here: Not allowed",
    );
    expect(failureMessage(problem(409, 'Resolved', problemTypes.alreadyResolved))).toBe(
      'This was already dealt with.',
    );
    expect(failureMessage(problem(409, 'wg0 is down', problemTypes.vpnCheckFailed))).toBe(
      'The VPN check failed, so nothing was sent: wg0 is down',
    );
    expect(failureMessage(problem(409, 'Nothing to import'))).toBe(
      "It couldn't be done: Nothing to import",
    );
    expect(failureMessage(new TypeError('Failed to fetch'))).toMatch(/didn't answer/);
  });
});

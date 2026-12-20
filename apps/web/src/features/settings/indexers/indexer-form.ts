import type { IndexerDefinition, IndexerEntry } from '@arrhub/contracts';
import type { api } from '@/api';
import type { BodyOf } from '../_shared/body';
import { isWebAddress } from '../_shared/problem';

export type CreateIndexerBody = BodyOf<typeof api.indexers.create>;
export type UpdateIndexerBody = BodyOf<typeof api.indexers.update>;

/** A Torznab address of your own, such as one from Jackett. */
export const torznab = 'torznab';

export interface IndexerForm {
  /** `torznab`, or the id of a bundled definition. Fixed once added. */
  source: string;
  name: string;
  baseUrl: string;
  /** `undefined` keeps the saved key, a string replaces it and `null` removes it. */
  apiKey: string | null | undefined;
  priority: string;
  minSeeders: string;
  useFlareSolverr: boolean;
  enabled: boolean;
}

export const toIndexerForm = (
  indexer: IndexerEntry | undefined,
  nextPriority: number,
): IndexerForm =>
  indexer
    ? {
        source: indexer.kind === 'torznab' ? torznab : (indexer.definitionId ?? torznab),
        name: indexer.name,
        baseUrl: indexer.baseUrl,
        apiKey: undefined,
        priority: String(indexer.priority),
        minSeeders: String(indexer.minSeeders),
        useFlareSolverr: indexer.useFlareSolverr,
        enabled: indexer.enabled,
      }
    : {
        source: torznab,
        name: '',
        baseUrl: '',
        apiKey: undefined,
        priority: String(nextPriority),
        minSeeders: '1',
        useFlareSolverr: false,
        enabled: true,
      };

/** Picks a bundled indexer, or Torznab, filling in its name and address. */
export const chooseSource = (
  form: IndexerForm,
  source: string,
  definitions: IndexerDefinition[],
): IndexerForm => {
  const definition = definitions.find(({ id }) => id === source);
  if (!definition) return { ...form, source: torznab };
  return { ...form, source, name: definition.name, baseUrl: definition.baseUrl };
};

const wholeNumber = (text: string, least: number) => {
  const value = Number(text);
  return text.trim() !== '' && Number.isInteger(value) && value >= least ? value : undefined;
};

export const indexerProblems = (form: IndexerForm): Record<string, string> => {
  const problems: Record<string, string> = {};
  if (form.name.trim() === '') problems['name'] = 'Give it a name.';
  if (!isWebAddress(form.baseUrl.trim())) problems['baseUrl'] = 'Give an http or https address.';
  if (wholeNumber(form.priority, 1) === undefined) problems['priority'] = 'A whole number from 1.';
  if (wholeNumber(form.minSeeders, 0) === undefined)
    problems['minSeeders'] = 'A whole number from 0.';
  return problems;
};

const fields = (form: IndexerForm) => ({
  name: form.name.trim(),
  baseUrl: form.baseUrl.trim(),
  enabled: form.enabled,
  priority: Number(form.priority),
  minSeeders: Number(form.minSeeders),
  useFlareSolverr: form.useFlareSolverr,
});

export const toCreateBody = (form: IndexerForm): CreateIndexerBody => ({
  ...fields(form),
  ...(form.source === torznab
    ? { kind: 'torznab' as const }
    : { kind: 'definition' as const, definitionId: form.source }),
  ...(form.apiKey && { apiKey: form.apiKey }),
});

/** What changed, and the new key if there is one. */
export const toUpdateBody = (form: IndexerForm, indexer: IndexerEntry): UpdateIndexerBody => {
  const body: UpdateIndexerBody = {};
  for (const [name, value] of Object.entries(fields(form))) {
    if (indexer[name as keyof typeof indexer] !== value) Object.assign(body, { [name]: value });
  }
  if (form.apiKey === null) body.apiKey = null;
  else if (form.apiKey) body.apiKey = form.apiKey;
  return body;
};

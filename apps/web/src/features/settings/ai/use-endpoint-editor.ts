import type { CheckResult } from '@arrhub/contracts';
import { computed, ref, shallowRef, watch } from 'vue';
import { api } from '@/api';
import { fieldErrors, problemMessage } from '../_shared/problem';
import { useAiSettingsStore } from './ai-settings-store';
import {
  type AiProtocol,
  dropsKey,
  type EndpointForm,
  endpointChanges,
  endpointProblems,
  toEndpointForm,
} from './endpoint-form';

/**
 * The form of one AI endpoint, with its problems and its connection test. It starts again when
 * the saved endpoint changes, and only then, so saving another card keeps what is typed here.
 */
export const useEndpointEditor = (slot: 'local' | 'frontier', protocol: AiProtocol) => {
  const store = useAiSettingsStore();
  const saved = computed(() => store.data?.[slot]);

  const form = ref<EndpointForm>(toEndpointForm(undefined, protocol));
  const touched = ref(new Set<string>());
  const attempted = shallowRef(false);
  const serverProblems = shallowRef<Record<string, string>>({});
  const checkResult = shallowRef<CheckResult>();

  /** Starts the form again from what is saved. */
  const reset = () => {
    form.value = toEndpointForm(saved.value, protocol);
    touched.value = new Set();
    attempted.value = false;
    serverProblems.value = {};
  };
  watch(() => JSON.stringify(saved.value ?? null), reset, { immediate: true });

  const problems = computed(() => endpointProblems(form.value));
  const valid = computed(() => Object.keys(problems.value).length === 0);
  /** Shown once someone tries to save, or for a field they have left. */
  const shownProblems = computed(() => {
    const shown: Record<string, string | undefined> = {};
    for (const field of ['baseUrl', 'model']) {
      shown[field] =
        serverProblems.value[`${slot}.${field}`] ??
        (attempted.value || touched.value.has(field) ? problems.value[field] : undefined);
    }
    return shown;
  });
  const touch = (field: string) => {
    touched.value.add(field);
    serverProblems.value = {};
  };

  const changes = computed(() => endpointChanges(form.value, saved.value));
  const changed = computed(() => Object.keys(changes.value).length > 0);
  const keyDropped = computed(() => dropsKey(form.value, saved.value));

  /** Notes a refused save: the fields it names, and one sentence for the rest. */
  const refused = (reason: unknown) => {
    serverProblems.value = fieldErrors(reason);
    return problemMessage(reason);
  };

  const testing = shallowRef(false);
  const testFailure = shallowRef<string>();
  /** Tests what is in the form, saved or not, and saves nothing. */
  const test = async () => {
    testing.value = true;
    checkResult.value = undefined;
    testFailure.value = undefined;
    try {
      checkResult.value = await api.ai.test({
        body: { endpoint: slot, changes: changes.value },
      });
    } catch (reason) {
      testFailure.value = problemMessage(reason);
    } finally {
      testing.value = false;
    }
  };

  return {
    saved,
    form,
    attempted,
    problems,
    valid,
    shownProblems,
    touch,
    changes,
    changed,
    keyDropped,
    refused,
    reset,
    test,
    testing,
    testFailure,
    checkResult,
  };
};

import { useRouter } from 'vue-router';

/**
 * Back to where this view was opened from, such as a Discover row or another title, as the
 * browser's back button would go. To Discover when it was opened from a link.
 */
export const useGoBack = () => {
  const router = useRouter();
  return () => {
    const state = window.history.state as { back?: unknown } | null;
    if (typeof state?.back === 'string') router.back();
    else void router.push('/discover');
  };
};

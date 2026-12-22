// web-push has no types of its own. These are the parts used here.
declare module 'web-push' {
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };

  /** Encrypts and signs a notification without sending it. */
  export function generateRequestDetails(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: {
      vapidDetails: { subject: string; publicKey: string; privateKey: string };
      TTL: number;
      urgency: 'normal' | 'high';
    },
  ): { endpoint: string; headers: Record<string, string | number>; body: Buffer };
}

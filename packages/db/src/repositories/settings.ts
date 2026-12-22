import {
  AiSettingsSchema,
  DownloadClientSettingsSchema,
  LanguageSettingsSchema,
} from '@arrhub/contracts';
import type {
  AiEndpointSettings,
  AiSettings,
  DownloadClientSettings,
  LanguageSettings,
} from '@arrhub/contracts';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Context } from '../context.js';
import { aiEndpoints, downloadClient, settings } from '../schema/settings.js';
import { fromRow, toRow } from './rows.js';

/**
 * Settings without secrets, one JSON value per key. `get` returns undefined for what was never
 * saved, so the feature that owns a setting decides its default.
 */
export class SettingsRepository {
  constructor(private readonly context: Context) {}

  get<Schema extends z.ZodType>(key: string, schema: Schema): z.output<Schema> | undefined {
    const row = this.context.db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, key))
      .get();
    return row && schema.parse(row.value);
  }

  /** The value must survive JSON. Never put a secret here: it would come back from `get`. */
  set(key: string, value: object | string | number | boolean): void {
    const row = { key, value, updatedAt: this.context.now() };
    this.context.db
      .insert(settings)
      .values(row)
      .onConflictDoUpdate({ target: settings.key, set: row })
      .run();
  }

  getLanguage(): LanguageSettings | undefined {
    return this.get('language', LanguageSettingsSchema);
  }

  setLanguage(value: LanguageSettings): void {
    this.set('language', LanguageSettingsSchema.parse(value));
  }
}

export type DownloadClientInput = Omit<DownloadClientSettings, 'hasPassword'> & {
  /** Leave out to keep the stored password, or pass null to clear it. */
  password?: string | null;
};

export class DownloadClientRepository {
  constructor(private readonly context: Context) {}

  /** Undefined until a download client is set up. */
  get(): DownloadClientSettings | undefined {
    const row = this.context.db
      .select({
        baseUrl: downloadClient.baseUrl,
        username: downloadClient.username,
        vpnInterface: downloadClient.vpnInterface,
        inContainer: downloadClient.inContainer,
        categories: downloadClient.categories,
        hasPassword: sql<number>`${downloadClient.password} is not null`,
      })
      .from(downloadClient)
      .get();
    return (
      row &&
      fromRow(DownloadClientSettingsSchema, { ...row, hasPassword: Boolean(row.hasPassword) })
    );
  }

  /** The stored secret. Never send it to a client or a log. */
  getPassword(): string | undefined {
    const row = this.context.db
      .select({ password: downloadClient.password })
      .from(downloadClient)
      .get();
    return row?.password ?? undefined;
  }

  /** Replaces every setting except the password. */
  save({ password = this.getPassword(), ...input }: DownloadClientInput): DownloadClientSettings {
    const next = DownloadClientSettingsSchema.parse({ ...input, hasPassword: Boolean(password) });
    const row = { ...toRow(downloadClient, next), id: 1, password: password || null };
    this.context.db
      .insert(downloadClient)
      .values(row)
      .onConflictDoUpdate({ target: downloadClient.id, set: row })
      .run();
    return next;
  }
}

export type AiSlot = 'local' | 'frontier';
export type AiEndpointInput = Omit<AiEndpointSettings, 'hasApiKey'> & {
  /** Leave out to keep the stored key, or pass null to clear it. */
  apiKey?: string | null;
};
export type AiSettingsInput = Omit<AiSettings, AiSlot> & {
  local?: AiEndpointInput;
  frontier?: AiEndpointInput;
};

export class AiSettingsRepository {
  private readonly settings: SettingsRepository;

  constructor(private readonly context: Context) {
    this.settings = new SettingsRepository(context);
  }

  /** Undefined until AI is set up. */
  get(): AiSettings | undefined {
    const general = this.settings.get('ai', z.record(z.string(), z.unknown()));
    if (!general) return undefined;
    const endpoints = this.context.db
      .select({
        slot: aiEndpoints.slot,
        protocol: aiEndpoints.protocol,
        baseUrl: aiEndpoints.baseUrl,
        model: aiEndpoints.model,
        hasApiKey: sql<number>`${aiEndpoints.apiKey} is not null`,
      })
      .from(aiEndpoints)
      .all()
      .map(({ slot, hasApiKey, ...endpoint }) => [
        slot,
        { ...endpoint, hasApiKey: Boolean(hasApiKey) },
      ]);
    return AiSettingsSchema.parse({ ...general, ...Object.fromEntries(endpoints) });
  }

  /** The stored secret. Never send it to a client or a log. */
  getApiKey(slot: AiSlot): string | undefined {
    const row = this.context.db
      .select({ apiKey: aiEndpoints.apiKey })
      .from(aiEndpoints)
      .where(eq(aiEndpoints.slot, slot))
      .get();
    return row?.apiKey ?? undefined;
  }

  /** Replaces every setting except the keys. Leaving an endpoint out removes it and its key. */
  save({ local, frontier, ...general }: AiSettingsInput): AiSettings {
    return this.context.db.transaction(() => {
      this.saveEndpoint('local', local);
      this.saveEndpoint('frontier', frontier);
      this.settings.set('ai', general);
      // Reading it back validates it, and a failure rolls the whole save back.
      const saved = this.get();
      if (!saved) throw new Error('AI settings were not saved');
      return saved;
    });
  }

  private saveEndpoint(slot: AiSlot, endpoint: AiEndpointInput | undefined): void {
    if (!endpoint) {
      this.context.db.delete(aiEndpoints).where(eq(aiEndpoints.slot, slot)).run();
      return;
    }
    const { protocol, baseUrl, model, apiKey = this.getApiKey(slot) } = endpoint;
    const row = { slot, protocol, baseUrl, model, apiKey: apiKey || null };
    this.context.db
      .insert(aiEndpoints)
      .values(row)
      .onConflictDoUpdate({ target: aiEndpoints.slot, set: row })
      .run();
  }
}

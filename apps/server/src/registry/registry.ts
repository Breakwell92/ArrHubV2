import type {
  AiClient,
  DownloadClient,
  IndexerId,
  IndexerProvider,
  LanguageStage,
  LanguageStagePlugin,
  MediaType,
  MediaTypeModule,
  MetadataProvider,
  MetadataSource,
} from '@arrhub/contracts';

/** The modules of one kind, by id. */
export class ModuleSet<Id extends string, Module> {
  readonly #modules = new Map<Id, Module>();

  constructor(
    private readonly kind: string,
    private readonly idOf: (module: Module) => Id,
  ) {}

  /** Throws when the id is taken. To change a module's settings, remove it and register anew. */
  register(module: Module): void {
    const id = this.idOf(module);
    if (this.#modules.has(id)) throw new Error(`There is already a ${this.kind} for ${id}`);
    this.#modules.set(id, module);
  }

  remove(id: Id): boolean {
    return this.#modules.delete(id);
  }

  get(id: Id): Module | undefined {
    return this.#modules.get(id);
  }

  list(): Module[] {
    return [...this.#modules.values()];
  }
}

/**
 * Every module the server runs with. Look one up when it is needed, not while the server starts,
 * because the feature that registers it may load later.
 */
export class Registry {
  readonly mediaTypes = new ModuleSet<MediaType, MediaTypeModule>('media module', ({ id }) => id);
  /** One for each enabled indexer in the database. */
  readonly indexers = new ModuleSet<IndexerId, IndexerProvider>(
    'indexer provider',
    ({ indexerId }) => indexerId,
  );
  readonly metadata = new ModuleSet<MetadataSource, MetadataProvider>(
    'metadata provider',
    ({ id }) => id,
  );
  readonly languageStages = new ModuleSet<LanguageStage, LanguageStagePlugin>(
    'language stage',
    ({ id }) => id,
  );
  /** At most one, as in the settings. Undefined until it is set up. */
  downloadClient: DownloadClient | undefined;
  /** Undefined until AI is set up. */
  ai: AiClient | undefined;
}

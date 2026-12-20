/** A definition that this engine can't run, or a setting that doesn't fit it. */
export class DefinitionError extends Error {
  override readonly name = 'DefinitionError';
}

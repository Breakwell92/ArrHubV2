/** The body that a call of the API client takes, such as `BodyOf<typeof api.settings.update>`. */
export type BodyOf<Call extends (input: never) => unknown> = NonNullable<
  NonNullable<Parameters<Call>[0]> extends { body?: infer Body } ? Body : never
>;

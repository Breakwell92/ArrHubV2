/** One choice in a FilterChoice. */
export interface FilterOption<V extends string> {
  value: V;
  label: string;
  /** Shown as a tooltip on the pill. */
  description?: string;
}

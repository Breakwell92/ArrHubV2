import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LanguageCodeSchema } from '@arrhub/contracts';
import { z } from 'zod';

// The same relative path from src and from dist.
const defaultFile = fileURLToPath(new URL('../../../data/groups.json', import.meta.url));

const GroupHabitSchema = z.strictObject({
  name: z.string().min(1),
  /** The title's original language, English, or both. */
  audio: z.enum(['original', 'en', 'original+en']),
  subtitles: z.array(LanguageCodeSchema).optional(),
  confidence: z.number().min(0).max(0.95),
  note: z.string().min(1).optional(),
});
export type GroupHabit = z.infer<typeof GroupHabitSchema>;

const GroupFileSchema = z.strictObject({
  about: z.string().optional(),
  groups: z.array(GroupHabitSchema),
});

/** Release groups' usual habits, looked up by name without case. */
export class GroupHabits {
  readonly #byName: ReadonlyMap<string, GroupHabit>;

  constructor(habits: readonly GroupHabit[]) {
    this.#byName = new Map(habits.map((habit) => [habit.name.toLowerCase(), habit]));
  }

  find(group: string | undefined): GroupHabit | undefined {
    return group === undefined ? undefined : this.#byName.get(group.toLowerCase());
  }
}

/** Reads `data/groups.json`, or another file in its format. Throws when the file is invalid. */
export function loadGroupHabits(file: string = defaultFile): GroupHabits {
  const parsed = GroupFileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`${file} is invalid: ${z.prettifyError(parsed.error)}`);
  return new GroupHabits(parsed.data.groups);
}

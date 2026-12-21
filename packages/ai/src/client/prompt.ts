/**
 * What a prompt may hold. Never TMDB data: not its titles, overviews, ratings, cast or anything
 * stored from it. A title from AniList, an indexer or the user's library folder is fine.
 */
export interface AiPromptParts {
  /** What the model is asked to do. Written in code, not taken from data. */
  task: string;
  /** A title from a non-TMDB source, such as AniList, an indexer or the release name itself. */
  title?: string;
  releaseNames?: readonly string[];
  /** File names, without their folders. Folders are dropped if given. */
  files?: readonly { name: string; sizeBytes?: number }[];
  /** Description text from an indexer or tracker. */
  description?: string;
  /** What the user typed. */
  userText?: string;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Lays out a prompt from the parts a model may see. The client scrubs it again before sending. */
export const aiPrompt = ({
  task,
  title,
  releaseNames = [],
  files = [],
  description,
  userText,
}: AiPromptParts): string => {
  const sections = [task];
  if (title !== undefined) sections.push(`Title: ${title}`);
  if (releaseNames.length > 0) {
    sections.push(`Release names:\n${releaseNames.map((name) => `- ${name}`).join('\n')}`);
  }
  if (files.length > 0) {
    const lines = files.map(({ name, sizeBytes }) =>
      sizeBytes === undefined
        ? `- ${baseName(name)}`
        : `- ${baseName(name)} (${String(sizeBytes)} bytes)`,
    );
    sections.push(`Files:\n${lines.join('\n')}`);
  }
  if (description !== undefined) sections.push(`Description:\n${description}`);
  if (userText !== undefined) sections.push(`The user wrote:\n${userText}`);
  return sections.join('\n\n');
};

import { PluginError } from '@arrhub/contracts';
import { parseXml, XmlDocumentType, XmlElement } from '@rgrove/parse-xml';

// Not allowed in XML, as themselves or as references, but real feeds have them in titles.
const invalidCharacters =
  // eslint-disable-next-line no-control-regex
  /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|&#(?:x0*(?:[0-8bcef]|1[\da-f])|0*(?:[0-8]|1[124-9]|2\d|3[01]));/gi;

/**
 * The root element. The parser never expands custom entities, and any DTD is refused. Its errors
 * quote the document, which can hold a key, so they aren't passed on.
 */
export function parseDocument(text: string): XmlElement {
  let document;
  try {
    document = parseXml(text.trimStart().replace(invalidCharacters, ''), {
      // Leaves HTML ones such as &nbsp; as they are.
      ignoreUndefinedEntities: true,
      preserveDocumentType: true,
    });
  } catch {
    throw new PluginError('bad_response', 'the indexer sent something that is not valid XML');
  }
  if (document.children.some((node) => node instanceof XmlDocumentType)) {
    throw new PluginError('bad_response', 'the indexer sent XML with a DTD, which is not allowed');
  }
  if (!document.root) throw new PluginError('bad_response', 'the indexer sent an empty document');
  return document.root;
}

/** Child elements by name, whatever their namespace prefix: some feeds pick their own. */
export const childrenOf = (parent: XmlElement | undefined, name: string): XmlElement[] =>
  (parent?.children ?? []).filter(
    (node): node is XmlElement =>
      node instanceof XmlElement && node.name.slice(node.name.indexOf(':') + 1) === name,
  );

export const childOf = (parent: XmlElement | undefined, name: string): XmlElement | undefined =>
  childrenOf(parent, name)[0];

/** Undefined when it is empty too. */
export const textOf = (parent: XmlElement, name: string): string | undefined =>
  childOf(parent, name)?.text.trim() || undefined;

/** Whole numbers without a sign. Undefined for anything else. */
export const toInteger = (text: string | undefined): number | undefined => {
  const value = /^\s*\d+\s*$/.test(text ?? '') ? Number(text) : undefined;
  return Number.isSafeInteger(value) ? value : undefined;
};

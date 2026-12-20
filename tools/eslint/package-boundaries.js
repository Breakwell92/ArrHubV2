import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';

/** @param {string} file */
function findPackageRoot(file) {
  let dir = dirname(file);
  while (!existsSync(join(dir, 'package.json'))) {
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return dir;
}

/**
 * Keeps workspace packages apart: a file may import its own package, Node built-ins and what its
 * package.json declares, and reaches other packages only through their exports.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const packageBoundaries = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      outside: "'{{source}}' leaves this package. Import the other package by name instead.",
      internals: "'{{source}}' is another package's internals. Import what it exports instead.",
      undeclared: "'{{name}}' is not declared in this package's package.json.",
      devOnly: "'{{name}}' is only a devDependency, so shipped code can't import it.",
    },
  },
  create(context) {
    const root = findPackageRoot(context.filename);
    if (!root) return {};

    /** @type {Record<string, Record<string, string> | string | undefined>} */
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const names = (/** @type {string} */ field) => Object.keys(manifest[field] ?? {});
    const runtime = new Set(
      ['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap(names),
    );
    const dev = new Set(names('devDependencies'));
    const inPackage = relative(root, context.filename).replaceAll('\\', '/');
    const shipped = inPackage.startsWith('src/') && !/\.test\.ts$/.test(inPackage);

    /**
     * @param {any} node - the import's source, null when there is none
     * @param {boolean} [typeOnly]
     */
    function check(node, typeOnly = false) {
      if (node?.type !== 'Literal' || typeof node.value !== 'string') return;
      const source = node.value;

      // '@/' is the package's own src folder, as shadcn-vue writes its imports.
      const own = source.startsWith('@/');
      if (own || source.startsWith('.')) {
        const path = own
          ? join(/** @type {string} */ (root), 'src', source.slice(2))
          : resolve(dirname(context.filename), source);
        const target = relative(/** @type {string} */ (root), path);
        if (/^\.\.([\\/]|$)/.test(target)) {
          context.report({ node, messageId: 'outside', data: { source } });
        }
        return;
      }
      if (isBuiltin(source)) return;

      const name = source.split('/', source.startsWith('@') ? 2 : 1).join('/');
      if (/^@arrhub\/[^/]+\/(src|dist)(\/|$)/.test(source)) {
        context.report({ node, messageId: 'internals', data: { source } });
      } else if (name === manifest.name || runtime.has(name)) {
        return;
      } else if (!dev.has(name)) {
        // Test tools come from the workspace root.
        if (!shipped && name === 'vitest') return;
        context.report({ node, messageId: 'undeclared', data: { name } });
      } else if (shipped && !typeOnly) {
        context.report({ node, messageId: 'devOnly', data: { name } });
      }
    }

    const checkSource = (/** @type {any} */ node) => {
      check(node.source, node.importKind === 'type' || node.exportKind === 'type');
    };
    return {
      ImportDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ExportAllDeclaration: checkSource,
      ImportExpression: checkSource,
      TSImportType: checkSource,
    };
  },
};

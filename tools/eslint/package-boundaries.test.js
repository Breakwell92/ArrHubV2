import { join } from 'node:path';
import { RuleTester } from 'eslint';
import ts from 'typescript-eslint';
import { describe, it } from 'vitest';
import { packageBoundaries } from './package-boundaries.js';

RuleTester.describe = describe;
RuleTester.it = it;

const web = join(import.meta.dirname, '../../apps/web');
const shipped = join(web, 'src/features/example.ts');
const test = join(web, 'src/features/example.test.ts');

new RuleTester({ languageOptions: { parser: ts.parser } }).run(
  'package-boundaries',
  packageBoundaries,
  {
    valid: [
      { filename: shipped, code: "import './other.js'; import '../main.js';" },
      { filename: shipped, code: "import '@/api'; import '@/components/ui/button';" },
      { filename: shipped, code: "import { readFileSync } from 'node:fs';" },
      { filename: shipped, code: "import { ref } from 'vue';" },
      { filename: shipped, code: "import '@arrhub/contracts';" },
      { filename: shipped, code: "import '@arrhub/contracts/client';" },
      { filename: shipped, code: "import type { Plugin } from 'vite';" },
      { filename: test, code: "import { it } from 'vitest'; import 'vite';" },
    ],
    invalid: [
      {
        filename: shipped,
        code: "import '@/../../../packages/parser/src/index.js';",
        errors: [{ messageId: 'outside' }],
      },
      {
        filename: shipped,
        code: "import '../../../../packages/parser/src/index.js';",
        errors: [{ messageId: 'outside' }],
      },
      {
        filename: shipped,
        code: "import '@arrhub/contracts/src/internal.js';",
        errors: [{ messageId: 'internals' }],
      },
      { filename: shipped, code: "import '@arrhub/db';", errors: [{ messageId: 'undeclared' }] },
      {
        filename: shipped,
        code: "export * from '@arrhub/parser';",
        errors: [{ messageId: 'undeclared' }],
      },
      {
        filename: shipped,
        code: "await import('@arrhub/parser');",
        errors: [{ messageId: 'undeclared' }],
      },
      { filename: shipped, code: "import 'vitest';", errors: [{ messageId: 'undeclared' }] },
      { filename: shipped, code: "import 'vite';", errors: [{ messageId: 'devOnly' }] },
    ],
  },
);

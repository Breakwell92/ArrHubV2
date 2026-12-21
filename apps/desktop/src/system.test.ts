import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  nodeFileSystem as fs,
  nodeIsPortFree,
  nodeRunCommand,
  nodeSpawnProcess,
} from './system.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arrhub-desktop-system-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('nodeFileSystem', () => {
  it('writes, reads, lists, moves and removes', async () => {
    const file = join(dir, 'a', 'b.json');
    expect(await fs.readText(file)).toBeUndefined();
    await fs.writeText(file, '{}');
    expect(await fs.readText(file)).toBe('{}');
    expect(await fs.readdir(join(dir, 'a'))).toEqual(['b.json']);
    await fs.rename(join(dir, 'a'), join(dir, 'c'));
    expect(await fs.exists(join(dir, 'c', 'b.json'))).toBe(true);
    await fs.remove(join(dir, 'c'));
    expect(await fs.exists(join(dir, 'c'))).toBe(false);
    await fs.remove(join(dir, 'missing'));
  });
});

describe('nodeRunCommand', () => {
  it('returns the exit code and output', async () => {
    const result = await nodeRunCommand(process.execPath, [
      '-e',
      'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)',
    ]);
    expect(result).toEqual({ code: 3, stdout: 'out', stderr: 'err' });
  });

  it('rejects when the program is missing', async () => {
    await expect(nodeRunCommand(join(dir, 'no-such-program'), [])).rejects.toThrow();
  });
});

describe('nodeSpawnProcess', () => {
  it('passes output and the exit code on', async () => {
    const child = nodeSpawnProcess(process.execPath, ['-e', 'console.log("hi"); process.exit(2)'], {
      cwd: dir,
    });
    let output = '';
    child.onOutput((text) => (output += text));
    const code = await new Promise((resolve) => {
      child.onExit(resolve);
    });
    expect(code).toBe(2);
    expect(output.trim()).toBe('hi');
  });

  it('reports a program that cannot start', async () => {
    const child = nodeSpawnProcess(join(dir, 'no-such-program'), [], {});
    const error = await new Promise((resolve) => {
      child.onExit((_code, failure) => {
        resolve(failure);
      });
    });
    expect(error).toBeInstanceOf(Error);
  });
});

describe('nodeIsPortFree', () => {
  it('sees a port in use', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(4557, '127.0.0.1', resolve));
    try {
      expect(await nodeIsPortFree(4557)).toBe(false);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    expect(await nodeIsPortFree(4557)).toBe(true);
  });
});

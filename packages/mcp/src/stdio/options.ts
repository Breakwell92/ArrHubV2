import { parseArgs } from 'node:util';

export const usage = `arrhub-mcp: ArrHub's MCP server on stdio, for clients that only start local programs.

  --url <address>   The MCP endpoint, such as http://192.168.1.10:4848/mcp. Or ARRHUB_MCP_URL.
                    Default http://127.0.0.1:4848/mcp.
  --token <token>   The MCP token from Settings. Better in ARRHUB_MCP_TOKEN, which other
                    programs can't read from the process list.
`;

/** Reads the address and token from the arguments, then the environment. An empty error asks for help. */
export const readOptions = (
  args: string[],
  env: NodeJS.ProcessEnv,
): { url: string; token: string } | { error: string } => {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: { url: { type: 'string' }, token: { type: 'string' }, help: { type: 'boolean' } },
    }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  if (values.help) return { error: '' };
  const url = values.url ?? (env.ARRHUB_MCP_URL || 'http://127.0.0.1:4848/mcp');
  const token = values.token ?? env.ARRHUB_MCP_TOKEN;
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    return { error: `${url} is not an http or https address` };
  }
  if (!token) return { error: 'Give the MCP token in ARRHUB_MCP_TOKEN or --token' };
  return { url, token };
};

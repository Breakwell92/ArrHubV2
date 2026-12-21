import { defineTool, jsonReply } from '../registry/tool.js';

/** The smallest tool: proves the registry and the API path work. */
export default defineTool({
  name: 'get_status',
  title: 'Server status',
  description: "ArrHub's version, when it started, and which AI model it uses.",
  sources: ['arrhub'],
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async (_input, { api, mcp }) => {
    const { version, startedAt, ai } = await api.system.status({ signal: mcp.mcpReq.signal });
    return jsonReply({ version, startedAt, ai: ai.inUse });
  },
});

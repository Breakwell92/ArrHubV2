import type { McpConfig } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import type { BodyOf } from '../_shared/body';

/** The MCP server's settings. Its token is stored hashed, so only whether there is one is known. */
export const useMcpStore = defineStore('mcp-settings', () => {
  const resource = useResource<McpConfig>((signal) => api.ai.getMcp({ signal }));

  const update = async (body: BodyOf<typeof api.ai.updateMcp>) => {
    const saved = await api.ai.updateMcp({ body });
    resource.set(saved);
    return saved;
  };

  /** Replaces the token. The new one is in the answer and nowhere else, so show it now. */
  const rotateToken = async () => {
    const { token } = await api.ai.rotateMcpToken();
    if (resource.data.value) resource.set({ ...resource.data.value, hasToken: true });
    else void resource.refresh();
    return token;
  };

  return { ...resource, update, rotateToken };
});

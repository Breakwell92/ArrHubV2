import { acceptedContent, inputRequired, inputResponse } from '@modelcontextprotocol/server';
import type { ServerContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ToolReply } from './tool.js';

const ConfirmSchema = z.object({
  confirm: z.boolean().describe('Yes to go ahead'),
});

/**
 * Asks the person, not the model, to confirm a change, through MCP elicitation. A write tool
 * calls it first and goes ahead only on `true`; anything else is the tool's reply:
 *
 * ```ts
 * const confirmed = confirm(context.mcp, `Grab ${name}?`);
 * if (confirmed !== true) return confirmed;
 * ```
 *
 * The first call answers with a request for input. The client asks the person and calls the
 * tool again with the same arguments and the answer, which this then reads. Clients of the
 * 2025 protocol get a real elicitation request instead, and the tool runs once.
 */
export const confirm = (mcp: ServerContext, message: string, key = 'confirm'): true | ToolReply => {
  const answer = inputResponse(mcp.mcpReq.inputResponses, key);
  if (answer.kind === 'missing') {
    return inputRequired({
      inputRequests: { [key]: inputRequired.elicit({ message, requestedSchema: ConfirmSchema }) },
    });
  }
  if (acceptedContent(mcp.mcpReq.inputResponses, key, ConfirmSchema)?.confirm === true) return true;
  return { content: [{ type: 'text', text: 'The user did not confirm, so nothing changed.' }] };
};

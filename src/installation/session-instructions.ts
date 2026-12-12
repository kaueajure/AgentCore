export const summaryToolName = 'agentcore_summary';

export const sessionInstruction =
  `At the start of every new session, call the AgentCore MCP tool \`${summaryToolName}\` once before doing substantive work. ` +
  'Use any returned metrics only for their configured project. If the tool is unavailable, continue with the task and report metrics as unavailable when they are relevant.';

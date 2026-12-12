export const summaryToolName = 'agentcore_summary';

export const legacySessionInstruction =
  `At the start of every new session, call the AgentCore MCP tool \`${summaryToolName}\` once before doing substantive work. ` +
  'Use any returned metrics only for their configured project. If the tool is unavailable, continue with the task and report metrics as unavailable when they are relevant.';

export const sessionInstruction =
  `At the start of each new session in this project, call the AgentCore MCP tool \`${summaryToolName}\` once before substantive work. ` +
  'Pass the current workspace root as the absolute `projectRoot`. If the tool is unavailable or the workspace does not match, continue and report metrics as unavailable when relevant.';

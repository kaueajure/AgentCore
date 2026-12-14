const messages = {
  'cli-arguments': 'Codex rejected the experiment command-line arguments.',
  'model-unavailable':
    'Codex reported that the requested model is invalid or unavailable.',
  authentication: 'Codex reported an authentication or authorization failure.',
  sandbox: 'Codex reported a sandbox or filesystem policy failure.',
  'mcp-startup':
    'Codex reported that the AgentCore MCP server failed to initialize.',
  'mcp-tool':
    'Codex reported a problem listing or calling the AgentCore MCP tool.',
  quota: 'Codex reported a usage limit or quota failure.',
  network: 'Codex reported a transport or connection failure.',
} as const;

export type CodexDiagnosticCode = keyof typeof messages;
export type CodexDiagnostic = { code: CodexDiagnosticCode; message: string };

/** Classify locally and retain only fixed text, never the provider's message. */
export function classifyCodexFailure(
  value: string,
): CodexDiagnosticCode | undefined {
  if (
    /^error: (?:unexpected argument\b|the following required arguments were not provided:)/i.test(
      value,
    )
  )
    return 'cli-arguments';
  if (
    /\b(?:model_not_found|invalid_model|unsupported_model|model_unavailable|model_access_denied)\b|\bmodel\b[^\r\n]{0,180}\b(?:not found|does not exist|not supported|not available|unavailable|do not have access|not allowed|not accessible)\b|\b(?:invalid|unknown|unsupported) model\b/i.test(
      value,
    )
  )
    return 'model-unavailable';
  if (
    /\b(?:usage limit|rate limit exceeded|insufficient_quota|quota exceeded)\b/i.test(
      value,
    )
  )
    return 'quota';
  if (
    /\b(?:unauthorized|invalid_api_key|invalid authentication|authentication failed|token expired|not logged in|login required|401 Unauthorized)\b/i.test(
      value,
    )
  )
    return 'authentication';
  if (
    /\b(?:sandbox|MXC)\b[^\r\n]{0,120}\b(?:fail(?:ed|ure)?|denied|error|not available|not supported|unavailable)\b|\b(?:failed|unable) to (?:start|initialize|set up) (?:the )?sandbox\b/i.test(
      value,
    )
  )
    return 'sandbox';
  if (
    /\bmcp\b[^\r\n]{0,180}\b(?:startup (?:failed|incomplete)|failed to start|failed to initialize|handshake|initialization failed|could not (?:open|connect))\b/i.test(
      value,
    )
  )
    return 'mcp-startup';
  if (
    /\bmcp\b[^\r\n]{0,140}\b(?:tool|tools\/list)\b[^\r\n]{0,100}\b(?:failed|requires approval|denied|not found)\b|\bagentcore_summary\b[^\r\n]{0,100}\b(?:failed|denied|not found)\b/i.test(
      value,
    )
  )
    return 'mcp-tool';
  if (
    /\b(?:connection refused|connection reset|network error|DNS lookup failed|connection timed out|stream disconnected)\b/i.test(
      value,
    )
  )
    return 'network';
  return undefined;
}

export function diagnosticText(code: CodexDiagnosticCode): CodexDiagnostic {
  return { code, message: messages[code] };
}

export function isModelIdentifier(value: string) {
  return (
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(value) &&
    !/^(?:model(?:[_.-]?(?:id|name))?|(?:your|my)[_.-]?model(?:[_.-]?(?:id|name))?|placeholder|changeme)$/i.test(
      value,
    )
  );
}

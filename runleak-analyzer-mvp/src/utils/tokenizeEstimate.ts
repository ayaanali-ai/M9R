export function estimateTokensFromText(text: string): number {
  return Math.ceil(text.split(/\s+/).length * 1.3);
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(1)}k`;
  }
  return tokens.toString();
}

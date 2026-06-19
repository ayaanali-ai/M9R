export function formatUsd(cents: number): string {
  return `$${cents.toFixed(2)}`;
}

export function formatUsdRange(low: number, high: number): string {
  return `$${low.toFixed(2)}–$${high.toFixed(2)}`;
}

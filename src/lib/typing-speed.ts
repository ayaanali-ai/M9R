export function cursorInterval(speed: unknown): number {
  return speed === "slow" ? 95 : speed === "fast" ? 15 : 48;
}

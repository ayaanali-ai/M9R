/** Continuous body of the island. The host draws the two top ears at lipWidth. */
export function notchBody(width: number, height: number, lipWidth: number, radius: number) {
  const inset = Math.max(0, (width - lipWidth) / 2);
  const shoulder = Math.min(20, inset * .45, height * .2);
  const flare = Math.min(13, inset * .4);
  const corner = Math.min(17, inset * .45);
  const r = Math.min(radius, height / 2);
  return [
    `M ${inset} 0 Q ${inset} ${shoulder} ${inset-flare} ${shoulder}`,
    `H ${corner} Q 0 ${shoulder} 0 ${shoulder+corner} V ${height-r} Q 0 ${height} ${r} ${height}`,
    `H ${width-r} Q ${width} ${height} ${width} ${height-r} V ${shoulder+corner}`,
    `Q ${width} ${shoulder} ${width-corner} ${shoulder} H ${width-inset+flare}`,
    `Q ${width-inset} ${shoulder} ${width-inset} 0 Z`
  ].join(" ");
}

/**
 * SwornSeal — OathLock's signature mark.
 * ----------------------------------------------------------------------------
 * A vector recreation of the official OathLock logomark (public/oathlock-logo.png):
 * a stencil-cut split "O" — two beveled bracket halves — with the red oath bar
 * at the center. Rendered as SVG so it stays crisp on dark surfaces, inherits
 * theme tokens, and can animate (the halves lock together, the bar stamps in).
 * Animation lives in OathMark.module.css and honors prefers-reduced-motion.
 * Keeps the 340-viewBox and `lp-seal` default class so existing call sites
 * (homepage hero, auth story panel, 404, product brand) work unchanged.
 */

import styles from "./OathMark.module.css";

export default function SwornSeal({
  className = "lp-seal",
  animated = true,
}: {
  className?: string;
  animated?: boolean;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 340 340"
      role="img"
      aria-label="OathLock logo"
    >
      {/* Left bracket half */}
      <path
        className={animated ? styles.halfLeft : undefined}
        d="M163,75 L125,75 L95,105 L95,235 L125,265 L163,265 L163,231 L143,231 L129,217 L129,123 L143,109 L163,109 Z"
        fill="var(--lp-ink, #f2ede4)"
      />
      {/* Right bracket half */}
      <path
        className={animated ? styles.halfRight : undefined}
        d="M177,75 L215,75 L245,105 L245,235 L215,265 L177,265 L177,231 L197,231 L211,217 L211,123 L197,109 L177,109 Z"
        fill="var(--lp-ink, #f2ede4)"
      />
      {/* Red oath bar */}
      <rect
        className={animated ? styles.bar : undefined}
        x="166"
        y="135"
        width="8"
        height="70"
        fill="var(--lp-oxblood-lit, #c23a50)"
      />
    </svg>
  );
}

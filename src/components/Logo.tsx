// Approved RunLeak mark: white bracket-style [ RL ] on transparent background.
// Inline vector (no font dependency, no raster asset). Canonical is all-white for
// dark UI; pass variant="blue" for the optional brand-blue-letters lockup.
// Standalone asset: public/runleak-logo.svg.
export default function Logo({
  size = 28,
  withWordmark = true,
  variant = "white",
  className = "",
}: {
  size?: number;
  withWordmark?: boolean;
  variant?: "white" | "blue";
  className?: string;
}) {
  const width = Math.round((size * 128) / 64);
  const letterStroke = variant === "blue" ? "#1E5BFF" : "#ffffff";
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <svg
        width={width}
        height={size}
        viewBox="0 0 128 64"
        fill="none"
        role="img"
        aria-label="RunLeak"
      >
        {/* white bracket-style [ ] */}
        <g stroke="#ffffff" strokeWidth="6" strokeLinecap="square">
          <path d="M26 11 H12 V53 H26" />
          <path d="M102 11 H116 V53 H102" />
        </g>
        {/* RL */}
        <g
          stroke={letterStroke}
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M44 53 V14 H56 a10 10 0 0 1 0 20 H44 M54 34 L66 53" />
          <path d="M80 14 V53 H96" />
        </g>
      </svg>
      {withWordmark && (
        <span className="text-base font-semibold tracking-tight">RunLeak</span>
      )}
    </span>
  );
}

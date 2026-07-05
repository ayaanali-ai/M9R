import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "OathLock — Every agent run, sworn to the record";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The OathLock logomark (vector twin of public/oathlock-logo.png). */
function Mark({ scale = 1 }: { scale?: number }) {
  const s = 340 * scale;
  return (
    <svg width={s} height={s} viewBox="0 0 340 340">
      <path
        d="M163,75 L125,75 L95,105 L95,235 L125,265 L163,265 L163,231 L143,231 L129,217 L129,123 L143,109 L163,109 Z"
        fill="#f2ede4"
      />
      <path
        d="M177,75 L215,75 L245,105 L245,235 L215,265 L177,265 L177,231 L197,231 L211,217 L211,123 L197,109 L177,109 Z"
        fill="#f2ede4"
      />
      <rect x="166" y="135" width="8" height="70" fill="#c23a50" />
    </svg>
  );
}

export default function OG() {
  return new ImageResponse(
    (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            justifyContent: "flex-end",
            padding: "64px 72px",
            background: "#09090b",
            fontFamily: "sans-serif",
            position: "relative",
            overflow: "hidden",
          }}
        >
          {/* Oxblood bloom */}
          <div
            style={{
              position: "absolute",
              top: "-160px",
              right: "-100px",
              width: "700px",
              height: "700px",
              borderRadius: "50%",
              background:
                "radial-gradient(circle, rgba(143,29,44,0.22) 0%, transparent 70%)",
            }}
          />
          {/* Guilloché grid */}
          <div
            style={{
              position: "absolute",
              inset: 0,
              backgroundImage:
                "linear-gradient(rgba(233,225,210,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(233,225,210,0.03) 1px, transparent 1px)",
              backgroundSize: "64px 64px",
            }}
          />

          {/* Brand row */}
          <div
            style={{
              position: "absolute",
              top: "52px",
              left: "72px",
              display: "flex",
              alignItems: "center",
              gap: "14px",
            }}
          >
            <Mark scale={0.13} />
            <span
              style={{
                color: "#f2ede4",
                fontSize: "20px",
                fontWeight: 700,
                letterSpacing: "-0.02em",
              }}
            >
              OathLock
            </span>
          </div>

          {/* Large watermark mark */}
          <div
            style={{
              position: "absolute",
              right: "56px",
              bottom: "44px",
              display: "flex",
              opacity: 0.9,
            }}
          >
            <Mark scale={0.62} />
          </div>

          {/* Eyebrow */}
          <div
            style={{
              fontSize: "13px",
              fontWeight: 600,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              color: "#c23a50",
              marginBottom: "20px",
            }}
          >
            Chain-of-custody for AI coding agents
          </div>

          {/* Headline */}
          <div
            style={{
              fontSize: "60px",
              fontWeight: 700,
              letterSpacing: "-0.035em",
              lineHeight: 1.02,
              color: "#f2ede4",
              maxWidth: "800px",
              marginBottom: "26px",
            }}
          >
            Every agent run, sworn to the record.
          </div>

          <div
            style={{
              fontSize: "22px",
              color: "#a7a09a",
              lineHeight: 1.5,
              maxWidth: "700px",
            }}
          >
            Seal what your agent did into tamper-evident, human-approved evidence
            — then bind the next run to the rules it earns.
          </div>
        </div>
      ),
      size,
  );
}

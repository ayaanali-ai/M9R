import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "OathLock — Forensic accountability for AI agents";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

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
          background: "#0a0a0a",
          fontFamily: "sans-serif",
          position: "relative",
          overflow: "hidden",
        }}
      >
        {/* Accent glow */}
        <div
          style={{
            position: "absolute",
            top: "-120px",
            right: "-80px",
            width: "600px",
            height: "600px",
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(143,29,44,0.18) 0%, transparent 70%)",
          }}
        />

        {/* Grid lines for depth */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage:
              "linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px)",
            backgroundSize: "64px 64px",
          }}
        />

        {/* Lock icon mark */}
        <div
          style={{
            position: "absolute",
            top: "52px",
            left: "72px",
            display: "flex",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <div
            style={{
              width: "36px",
              height: "36px",
              borderRadius: "10px",
              background: "rgba(143,29,44,0.25)",
              border: "1px solid rgba(183,91,103,0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {/* Lock SVG path approximation via text */}
            <span style={{ color: "#d78691", fontSize: "18px" }}>&#x1F512;</span>
          </div>
          <span
            style={{
              color: "#e4e4e7",
              fontSize: "16px",
              fontWeight: 600,
              letterSpacing: "-0.02em",
            }}
          >
            OathLock
          </span>
        </div>

        {/* Eyebrow */}
        <div
          style={{
            fontSize: "12px",
            fontWeight: 500,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: "#8f1d2c",
            marginBottom: "20px",
          }}
        >
          Forensic accountability layer
        </div>

        {/* Headline */}
        <div
          style={{
            fontSize: "58px",
            fontWeight: 700,
            letterSpacing: "-0.04em",
            lineHeight: 1.0,
            color: "#f5f0e8",
            maxWidth: "860px",
            marginBottom: "28px",
          }}
        >
          Know exactly what your AI agents did.
        </div>

        {/* Sub */}
        <div
          style={{
            fontSize: "22px",
            color: "#888888",
            lineHeight: 1.5,
            maxWidth: "740px",
            marginBottom: "40px",
          }}
        >
          Upload a trace. Get a Blackbox Report with findings, cost waste, and security signals. Turn lessons into persistent rules.
        </div>

        {/* Badges */}
        <div style={{ display: "flex", gap: "12px" }}>
          {["Blackbox Reports", "Cost & Waste Detection", "MTM Security Signals", "Prevention Rules"].map(
            (label) => (
              <div
                key={label}
                style={{
                  padding: "6px 14px",
                  borderRadius: "999px",
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.09)",
                  color: "#a1a1aa",
                  fontSize: "13px",
                  fontWeight: 500,
                }}
              >
                {label}
              </div>
            ),
          )}
        </div>
      </div>
    ),
    { ...size },
  );
}

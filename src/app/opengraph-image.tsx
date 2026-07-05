import { ImageResponse } from "next/og";

export const runtime = "edge";

export const alt = "OathLock — Repo control for AI coding agents";
export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background:
            "linear-gradient(135deg, #070A0F 0%, #10151F 55%, #210B12 100%)",
          color: "#F8FAFC",
          padding: "72px",
          fontFamily: "Inter, Arial, sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "22px",
            fontSize: 34,
            letterSpacing: "-0.02em",
            color: "#CBD5E1",
          }}
        >
          <div
            style={{
              width: 58,
              height: 58,
              borderRadius: 18,
              border: "1px solid #64748B",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#F8FAFC",
              fontWeight: 700,
            }}
          >
            OL
          </div>
          <span>OathLock</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "26px" }}>
          <div
            style={{
              fontSize: 78,
              lineHeight: 0.98,
              fontWeight: 760,
              letterSpacing: "-0.06em",
              maxWidth: 980,
            }}
          >
            Repo control for AI coding agents.
          </div>

          <div
            style={{
              fontSize: 34,
              lineHeight: 1.25,
              color: "#CBD5E1",
              maxWidth: 940,
            }}
          >
            Rules before the run. Evidence after the run. Review record before
            trust.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: "16px",
            fontSize: 24,
            color: "#94A3B8",
          }}
        >
          <span>Preflight</span>
          <span>•</span>
          <span>Run Passport</span>
          <span>•</span>
          <span>Human Review</span>
        </div>
      </div>
    ),
    size,
  );
}

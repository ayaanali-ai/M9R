/**
 * SwornSeal — OathLock's signature object.
 * ----------------------------------------------------------------------------
 * An engraved wax/notary seal: brass bezel + rotating ticks, arced sworn text,
 * an embossed oxblood core, and a padlock-in-O monogram (oath + lock). Ticks are
 * computed at render (server-safe). Rotation is disabled under reduced-motion via
 * the `.lp-seal` CSS. Reused on the homepage and the auth story panel.
 */

const TICKS = Array.from({ length: 60 }, (_, i) => {
  const a = (i * 6 * Math.PI) / 180;
  const long = i % 5 === 0;
  const r1 = long ? 134 : 139;
  const r2 = 146;
  return {
    x1: 170 + Math.cos(a) * r1,
    y1: 170 + Math.sin(a) * r1,
    x2: 170 + Math.cos(a) * r2,
    y2: 170 + Math.sin(a) * r2,
    w: long ? 1.8 : 1.2,
  };
});

export default function SwornSeal({ className = "lp-seal" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 340 340" role="img" aria-label="OathLock sworn-record seal">
      <defs>
        <radialGradient id="lpWax" cx="40%" cy="34%" r="72%">
          <stop offset="0%" stopColor="#c23a50" />
          <stop offset="52%" stopColor="#8f1d2c" />
          <stop offset="100%" stopColor="#420d16" />
        </radialGradient>
        <radialGradient id="lpCore" cx="42%" cy="36%" r="70%">
          <stop offset="0%" stopColor="#d24a60" />
          <stop offset="60%" stopColor="#8f1d2c" />
          <stop offset="100%" stopColor="#380b12" />
        </radialGradient>
        <path id="lpArc" d="M170,170 m-118,0 a118,118 0 1,1 236,0 a118,118 0 1,1 -236,0" fill="none" />
      </defs>

      <circle cx="170" cy="170" r="164" fill="none" stroke="#7c6743" strokeWidth="1" opacity="0.5" />
      <circle cx="170" cy="170" r="150" fill="url(#lpWax)" stroke="#b9975b" strokeWidth="1.5" />

      <g className="lp-spin" stroke="#f2ede4" strokeWidth="1.4" opacity="0.5">
        {TICKS.map((t, i) => (
          <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} strokeWidth={t.w} />
        ))}
      </g>

      <g className="lp-spin-rev">
        <text fontFamily="var(--font-geist-mono), monospace" fontSize="10.5" letterSpacing="4.4" fill="#f2ede4" opacity="0.82">
          <textPath href="#lpArc" startOffset="0%">
            · OATHLOCK · SWORN RECORD · TAMPER-EVIDENT · CHAIN OF CUSTODY&nbsp;
          </textPath>
        </text>
      </g>

      <circle cx="170" cy="170" r="120" fill="none" stroke="#f2ede4" strokeWidth="1" opacity="0.22" />
      <circle cx="170" cy="170" r="112" fill="none" stroke="#f2ede4" strokeWidth="1" opacity="0.12" />
      <circle cx="170" cy="170" r="96" fill="url(#lpCore)" stroke="#b9975b" strokeWidth="1.2" />
      <circle cx="170" cy="170" r="96" fill="none" stroke="#000" strokeWidth="6" opacity="0.18" />

      <g transform="translate(170,170)" fill="none" stroke="#f2ede4" strokeLinecap="round">
        <circle r="50" strokeWidth="6" opacity="0.92" />
        <path d="M0,-30 L0,26 L26,26" strokeWidth="7" opacity="0.92" />
        <path d="M-16,-30 a16,16 0 0,1 32,0" strokeWidth="5" opacity="0.7" />
      </g>
    </svg>
  );
}

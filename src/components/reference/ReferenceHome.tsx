"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState, type CSSProperties } from "react";
import InviteDialog from "@/components/world/InviteDialog";
import FolderCards from "./FolderCards";
import FooterCollage from "./FooterCollage";
import WaitlistDialog from "./WaitlistDialog";
import s from "./ReferenceHome.module.css";

const mark = "/reference-innerwebs/m9r-logo-transparent.png";
const logoFrames = [
  "/m9r-collage/pin-error-wings.jpg",
  "/m9r-collage/pin-halftone.jpg",
  "/m9r-collage/pin-creation.jpg",
  "/m9r-collage/pin-clear-mac.jpg",
  "/m9r-collage/pin-computers-alive.jpg",
  "/m9r-collage/pin-cursors.jpg",
  "/m9r-collage/pin-error-angel.jpg",
];

function BrandMark() {
  const [activeFrame, setActiveFrame] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      setActiveFrame((frame) => (frame + 1) % logoFrames.length);
    }, 2600);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className={s.brandMark} role="img" aria-label="M9R">
      <div className={s.brandMask} aria-hidden="true">
        {logoFrames.map((src, index) => (
          <img
            key={src}
            className={s.brandFrame}
            src={src}
            alt=""
            fetchPriority={index === 0 ? "high" : undefined}
            style={{ "--active": activeFrame === index ? 1 : 0 } as CSSProperties}
          />
        ))}
      </div>
      <img className={s.brandRelief} src={mark} alt="" />
    </div>
  );
}

export default function ReferenceHome({
  configured,
  authNext,
  openWaitlist = false,
}: {
  configured: boolean;
  authNext?: string;
  openWaitlist?: boolean;
}) {
  const [waitlistOpen, setWaitlistOpen] = useState(openWaitlist);

  return (
    <div className={s.blankCanvas}>
      <a href="#hero" className={s.skip}>Skip to content</a>
      <main>
        <section id="hero" className={s.canvasHero} aria-label="M9R">
          <BrandMark />
          <h1>Removing humans<br />from computers.</h1>
          <div className={s.canvasActions}>
            <button className={s.canvasJoin} type="button" onClick={() => setWaitlistOpen(true)}>
              Join the waitlist <span aria-hidden="true">→</span>
            </button>
          </div>
        </section>
        <FolderCards />
      </main>
      <FooterCollage />
      <WaitlistDialog open={waitlistOpen} onClose={() => setWaitlistOpen(false)} />
      {authNext && <InviteDialog configured={configured} next={authNext} />}
    </div>
  );
}

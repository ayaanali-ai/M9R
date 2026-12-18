"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CONTACT_MAILTO } from "@/lib/contact";
import s from "./FooterCollage.module.css";

const panels = [
  { src: "pin-creation.jpg", className: s.creation, sizes: "22vw" },
  { src: "pin-error-wings.jpg", className: s.wings, sizes: "20vw" },
  { src: "pin-cursors.jpg", className: s.cursors, sizes: "15vw" },
  { src: "pin-clear-mac.jpg", className: s.mac, sizes: "26vw" },
  { src: "pin-error-angel.jpg", className: s.angel, sizes: "30vw" },
  { src: "pin-halftone.jpg", className: s.halftone, sizes: "15vw" },
  { src: "pin-computers-alive.jpg", className: s.alive, sizes: "26vw" },
];

export default function FooterCollage() {
  const [revealed, setRevealed] = useState(false);
  const revealPending = useRef(false);
  const collage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (revealed) return;

    const atPageEnd = () => {
      const page = document.scrollingElement;
      return page && page.scrollHeight - page.scrollTop - page.clientHeight <= 2;
    };
    const reveal = () => {
      if (revealPending.current || document.querySelector("dialog[open]")) return;
      revealPending.current = true;
      setRevealed(true);
    };

    let touchOrigin: Touch | null = null;
    const onTouchStart = (event: TouchEvent) => {
      touchOrigin = event.touches.length === 1 && atPageEnd() ? event.touches[0] : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!touchOrigin || event.touches.length !== 1 || !atPageEnd()) return;
      const touch = event.touches[0];
      const upwardTravel = touchOrigin.clientY - touch.clientY;
      if (upwardTravel >= 24 && upwardTravel > Math.abs(touchOrigin.clientX - touch.clientX)) reveal();
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.defaultPrevented && event.deltaY > Math.abs(event.deltaX) && atPageEnd()) reveal();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.shiftKey || !atPageEnd()) return;
      const target = event.target;
      if (target instanceof Element && target.closest("button, input, select, textarea, [contenteditable=true]")) return;
      if (["ArrowDown", "PageDown", "End", " "].includes(event.key)) reveal();
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [revealed]);

  useEffect(() => {
    if (!revealed) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    collage.current?.scrollIntoView({ block: "end", behavior });
  }, [revealed]);

  return (
    <footer className={s.footer}>
      <div className={s.inner}>
        <div className={s.wordmark} role="img" aria-label="M9R">
          <span aria-hidden="true">M</span>
          <span className={s.symbol} aria-hidden="true">+</span>
          <span aria-hidden="true">9</span>
          <span className={s.symbol} aria-hidden="true">[ ]</span>
          <span aria-hidden="true">R</span>
        </div>
        <div className={s.details}>
          <ul className={s.links}>
            <li><a href="https://x.com/usem9r">X @usem9r</a></li>
            <li><a href={CONTACT_MAILTO}>Email</a></li>
            <li><Link href="/terms">Terms of Service</Link></li>
            <li><Link href="/privacy">Privacy Policy</Link></li>
            <li><Link href="/cookies">Cookie Policy</Link></li>
          </ul>
          <small>© M9R, Inc. 2026</small>
        </div>
      </div>
      <div ref={collage} className={s.reveal} data-revealed={revealed} aria-hidden="true">
        <div className={s.collage}>
          {panels.map(({ src, className, sizes }) => (
            <div className={`${s.panel} ${className}`} key={src}>
              <Image fill sizes={sizes} src={`/m9r-collage/${src}`} alt="" />
            </div>
          ))}
          <div className={`${s.panel} ${s.purple}`}>M</div>
          <div className={`${s.panel} ${s.mustard}`}>9</div>
          <div className={`${s.panel} ${s.olive}`}>R</div>
          <div className={`${s.panel} ${s.black}`}>ARE</div>
          <div className={`${s.panel} ${s.lime}`}>AI</div>
        </div>
      </div>
    </footer>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import InviteDialog from "@/components/world/InviteDialog";
import WaitlistDialog from "./WaitlistDialog";
import styles from "./DesktopHome.module.css";

type BatteryManager = EventTarget & { level: number; charging: boolean };

const cards = [
  { code: "HOW-01", label: "How it works", color: "black", summary: "Let an agent work through the controls already on your computer." },
  { code: "LOC-02", label: "Local first", color: "white", summary: "Your agents, your computer, and your data stay here." },
  { code: "PRC-03", label: "Pricing", color: "blue", summary: "$17 per month for the first 500 members, then $27 per month." },
  { code: "FAQ-04", label: "FAQ", color: "yellow", summary: "Answers about privacy, access, setup, and control." },
  { code: "DOC-05", label: "Docs", color: "green", summary: "Install M9R and connect the agents you already use." },
  { code: "LEG-06", label: "Legal", color: "grey", summary: "Terms, privacy, and cookie information." },
] as const;

type DesktopCard = (typeof cards)[number];
type CardCode = DesktopCard["code"];
type CardOffset = { x: number; y: number };

const INSERT_MS = 300;

function readerOffset(origin: HTMLElement | undefined, reader: HTMLElement | null): CardOffset {
  const card = origin?.getBoundingClientRect();
  const slot = reader?.getBoundingClientRect();
  if (!card || !slot) return { x: 0, y: 0 };
  return {
    x: slot.left + slot.width / 2 - (card.left + card.width / 2),
    y: slot.top - (card.top + card.height / 2),
  };
}

function SystemStatus() {
  const [clock, setClock] = useState("");
  const [battery, setBattery] = useState<{ level: number; charging: boolean }>();

  useEffect(() => {
    const formatter = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
    const updateClock = () => setClock(formatter.format(new Date()));
    updateClock();
    const timer = window.setInterval(updateClock, 10_000);
    let live = true;
    let manager: BatteryManager | undefined;
    const updateBattery = () => {
      if (manager) setBattery({ level: Math.round(manager.level * 100), charging: manager.charging });
    };
    const batteryApi = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
    void batteryApi.getBattery?.().then((result) => {
      if (!live) return;
      manager = result;
      manager.addEventListener("levelchange", updateBattery);
      manager.addEventListener("chargingchange", updateBattery);
      updateBattery();
    }).catch(() => undefined);
    return () => {
      live = false;
      window.clearInterval(timer);
      manager?.removeEventListener("levelchange", updateBattery);
      manager?.removeEventListener("chargingchange", updateBattery);
    };
  }, []);

  return <div className={styles.systemStatus} aria-label="System status">
    <span className={styles.statusIcon} aria-hidden="true">⌁</span>
    <span className={styles.statusIcon} aria-hidden="true">◉</span>
    {battery && <span className={styles.battery} aria-label={`Battery ${battery.level}%${battery.charging ? ", charging" : ""}`}>
      <span className={styles.batteryCell} aria-hidden="true"><i style={{ width: `${battery.level}%` }} /></span>
      <span>{battery.level}%</span>
    </span>}
    <time>{clock || " "}</time>
    <span className={styles.userName}>USER</span>
    <span className={styles.statusIcon} aria-hidden="true">⌕</span>
    <span className={styles.statusIcon} aria-hidden="true">☷</span>
  </div>;
}

export default function DesktopHome({
  configured,
  authNext,
  openWaitlist = false,
}: {
  configured: boolean;
  authNext?: string;
  openWaitlist?: boolean;
}) {
  const [waitlistOpen, setWaitlistOpen] = useState(openWaitlist);
  const [insertedCard, setInsertedCard] = useState<DesktopCard | null>(null);
  const [openCard, setOpenCard] = useState<DesktopCard | null>(null);
  const [offset, setOffset] = useState<CardOffset>({ x: 0, y: 0 });
  const cardOrigins = useRef<Partial<Record<CardCode, HTMLSpanElement>>>({});
  const reader = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const waitlistButton = useRef<HTMLButtonElement>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeWaitlist = useCallback(() => setWaitlistOpen(false), []);

  useEffect(() => {
    if (!insertedCard) return;
    const origin = cardOrigins.current[insertedCard.code];
    const slot = reader.current;
    if (!origin || !slot) return;
    const update = () => {
      const next = readerOffset(origin, slot);
      setOffset((current) => current.x === next.x && current.y === next.y ? current : next);
    };
    const observer = new ResizeObserver(update);
    observer.observe(origin);
    observer.observe(slot);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [insertedCard]);

  useEffect(() => () => window.clearTimeout(openTimer.current), []);
  useEffect(() => {
    if (openCard) closeButton.current?.focus({ preventScroll: true });
  }, [openCard]);

  function ejectCard(restoreFocus = true) {
    window.clearTimeout(openTimer.current);
    setOpenCard(null);
    setInsertedCard(null);
    if (restoreFocus && insertedCard) {
      cardOrigins.current[insertedCard.code]?.closest("button")?.focus({ preventScroll: true });
    }
  }

  function selectCard(card: DesktopCard) {
    if (card === insertedCard) {
      ejectCard();
      return;
    }

    window.clearTimeout(openTimer.current);
    setOpenCard(null);
    setOffset(readerOffset(cardOrigins.current[card.code], reader.current));
    setInsertedCard(card);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setOpenCard(card);
    } else {
      openTimer.current = window.setTimeout(() => setOpenCard(card), INSERT_MS);
    }
  }

  function showWaitlist() {
    if (closeButton.current?.closest("dialog")?.contains(document.activeElement)) {
      waitlistButton.current?.focus({ preventScroll: true });
    }
    ejectCard(false);
    setWaitlistOpen(true);
  }

  return <div className={styles.desktop}>
    <div className={styles.crtTop} aria-hidden="true"><img src="/reference-innerwebs/29b917084067f0b0.webp" alt="" /></div>
    <div className={styles.crtBottom} aria-hidden="true"><img src="/reference-innerwebs/9a18f35b2adad8d3.webp" alt="" /></div>
    <div className={styles.bezel} aria-hidden="true" />

    <header className={styles.menuBar}>
      <nav className={styles.desktopMenus} aria-label="Desktop menu">
        <span className={styles.appleMark} aria-hidden="true"></span>
        <span className={styles.finderName}>Finder</span>
        <span>File</span><span>Edit</span><span>View</span><span>Go</span><span>Window</span><span>Help</span>
      </nav>
      <div className={styles.menuRight}>
        <SystemStatus />
        <button type="button" className={styles.joinTop} onClick={showWaitlist}>Join <span aria-hidden="true">↗</span></button>
      </div>
    </header>

    <main className={styles.workspace} onKeyDown={(event) => {
      if (event.key === "Escape" && insertedCard) {
        event.preventDefault();
        ejectCard();
      }
    }}>
      <nav className={styles.cardRail} aria-label="Desktop SD cards">
        {cards.map((card) => {
          const inserted = card === insertedCard;
          const travelStyle = inserted
            ? { "--slot-x": `${offset.x}px`, "--slot-y": `${offset.y}px` } as CSSProperties
            : undefined;

          return (
            <button key={card.code} type="button" className={styles.cardButton}
              aria-pressed={inserted} onClick={() => selectCard(card)}>
              <span className={styles.cardOrigin} aria-hidden="true" ref={(node) => {
                if (node) cardOrigins.current[card.code] = node;
                else delete cardOrigins.current[card.code];
              }}>
                <span className={styles.cardTraveler} data-inserted={inserted || undefined} style={travelStyle}>
                  <span className={styles.sdCard} data-color={card.color}>
                    <span className={styles.sdFace}><span>{card.code}</span></span>
                  </span>
                </span>
              </span>
              <span className={styles.cardLabel}>{card.label}</span>
            </button>
          );
        })}
      </nav>

      <button ref={waitlistButton} type="button" className={`${styles.cardButton} ${styles.waitlistCard}`}
        onClick={showWaitlist} aria-haspopup="dialog">
        <span className={styles.cardOrigin} aria-hidden="true">
          <span className={styles.sdCard} data-color="glass">
            <span className={styles.sdFace}><span>↗</span></span>
          </span>
        </span>
        <span className={styles.cardLabel}>Join the waitlist</span>
      </button>

      {openCard && <dialog open className={styles.folderWindow} aria-labelledby="desktop-folder-title">
        <div className={styles.folderTitle}>
          <h2 id="desktop-folder-title">{openCard.label}</h2>
          <button ref={closeButton} type="button" aria-label={`Close ${openCard.label}`} onClick={() => ejectCard()}>×</button>
        </div>
        <div className={styles.folderBody}>
          <p>{openCard.summary}</p>
          <div className={styles.folderActions}>
            <button type="button" onClick={showWaitlist}>Join the waitlist</button>
          </div>
        </div>
      </dialog>}

      <div ref={reader} className={styles.cardReader} data-occupied={Boolean(insertedCard) || undefined}>
        <span className={styles.readerRecess} aria-hidden="true" />
        {insertedCard && <button type="button" className={styles.readerEject}
          aria-label={`Eject ${insertedCard.label} SD card`} onClick={() => ejectCard()} />}
      </div>

      <div className={styles.desktopReadout}><span>AGENT READY</span><i /> <span>YOUR MACHINE · YOUR SESSION</span></div>
    </main>

    <WaitlistDialog open={waitlistOpen} onClose={closeWaitlist} />
    {authNext && <InviteDialog configured={configured} next={authNext} />}
  </div>;
}

"use client";

import { useState, type CSSProperties } from "react";
import styles from "./FolderCards.module.css";

const BACK_PATH = "M0 56A22 22 0 0 1 22 34L146 34C170 34 172 0 198 0L318 0A22 22 0 0 1 340 22L340 250A22 22 0 0 1 318 272L22 272A22 22 0 0 1 0 250Z";
const FRONT_PATH = "M0 22A22 22 0 0 1 22 0L118 0C144 0 146 32 172 32L318 32A22 22 0 0 1 340 54L340 176A22 22 0 0 1 318 198L22 198A22 22 0 0 1 0 176Z";

const placements = [
  { x: 8, y: 36, rotate: -8 },
  { x: 22, y: 6, rotate: 5 },
  { x: 36, y: 62, rotate: -4 },
  { x: 50, y: 20, rotate: 7 },
  { x: 64, y: 64, rotate: -6 },
  { x: 78, y: 8, rotate: 4 },
  { x: 92, y: 42, rotate: -5 },
];

function FolderCard({ index, placement }: { index: number; placement: (typeof placements)[number] }) {
  const [open, setOpen] = useState(false);
  const style = {
    "--folder-x": `${placement.x}%`,
    "--folder-y": `${placement.y}px`,
    "--folder-rotation": `${placement.rotate}deg`,
    "--folder-order": index + 1,
  } as CSSProperties;

  return (
    <button
      className={styles.folder}
      style={style}
      type="button"
      data-open={open || undefined}
      aria-label={`${open ? "Close" : "Open"} blank folder ${index + 1}`}
      aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
    >
      <span className={styles.folderGraphic} aria-hidden="true">
        <svg className={styles.back} viewBox="0 0 340 272" preserveAspectRatio="none">
          <path d={BACK_PATH} />
        </svg>
        <span className={styles.sheets}>
          {[0, 1, 2].map((sheet) => (
            <span className={styles.sheet} key={sheet} style={{ "--sheet": sheet } as CSSProperties}>
              <span className={styles.paperMarks}><i /><i /><i /></span>
            </span>
          ))}
        </span>
        <svg className={styles.front} viewBox="0 0 340 198" preserveAspectRatio="none">
          <path d={FRONT_PATH} />
        </svg>
        <span className={styles.highlight} />
      </span>
    </button>
  );
}

export default function FolderCards() {
  return (
    <section className={styles.stage} aria-label="Blank folder card preview">
      <h2 className={styles.srOnly}>Folder card preview</h2>
      <div className={styles.field}>
        {placements.map((placement, index) => (
          <FolderCard key={index} index={index} placement={placement} />
        ))}
      </div>
    </section>
  );
}

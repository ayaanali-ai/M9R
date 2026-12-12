import styles from "./desktop-screen.module.css";

export default function DesktopScreen() {
  return (
    <main className={styles.screen} aria-label="M9R desktop">
      <div className={styles.layout} aria-hidden="true">
        <div className={`${styles.zone} ${styles.rail}`} data-zone="rail" />
        <div className={`${styles.zone} ${styles.hero}`} data-zone="hero" />
        <div className={`${styles.zone} ${styles.waitlist}`} data-zone="waitlist" />
        <div className={`${styles.zone} ${styles.bottom}`} data-zone="bottom" />
      </div>
    </main>
  );
}

import styles from "./StatusClient.module.css";

export function StatusSkeleton() {
  return (
    <div className={styles.skeletonWrap} aria-hidden="true" data-testid="status-skeleton">
      <div className={`${styles.banner} ${styles.skeletonBanner}`} />
      <div className={styles.kpis}>
        {Array.from({ length: 3 }).map((_, i) => <div key={i} className={`${styles.panel} ${styles.kpiCard} ${styles.skeletonLine}`} />)}
      </div>
      <div className={styles.services}>
        {Array.from({ length: 4 }).map((_, i) => <div key={i} className={`${styles.panel} ${styles.kpiCard} ${styles.skeletonLine}`} />)}
      </div>
    </div>
  );
}

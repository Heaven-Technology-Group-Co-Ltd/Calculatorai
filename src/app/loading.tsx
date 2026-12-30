import styles from "./loading.module.css";

export default function Loading() {
  return <div aria-hidden="true" className={styles.fill} />;
}

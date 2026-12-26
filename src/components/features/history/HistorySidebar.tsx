"use client";

import React, { useCallback } from "react";
import { Clock, Trash2, X } from "lucide-react";
import { uiTranslations } from "@/lib/translations";
import {
  historyCopy,
  MOBILE_HISTORY_ID,
  HistorySidebarProps,
  HistoryItemData,
} from "./HistorySidebar.data";
import styles from "./HistorySidebar.module.css";
import { useDialog } from "@/hooks/useDialog";

function HistoryItem({
  item,
  onRestore,
  onDeleteItem,
  canChange,
  copy,
}: {
  item: HistoryItemData;
  onRestore: (item: HistoryItemData) => void;
  onDeleteItem: (id: string) => void;
  canChange: boolean;
  copy: ReturnType<typeof historyCopy>;
}) {
  const onClick = useCallback(() => onRestore(item), [item, onRestore]);
  const onDeleteClick = useCallback(
    () => onDeleteItem(item.id),
    [item.id, onDeleteItem]
  );

  return (
    <div className={`hs-item ${styles.itemCard}`}>
      <button
        type="button"
        className={styles.itemRestoreBtn}
        onClick={onClick}
      >
        <div className="hs-item-title">{item.calcTitle}</div>
        {item.results?.length ? (
          <div className={`hs-item-result ${styles.itemResults}`}>
            {item.results.map((entry) => (
              <span key={entry.key} className={styles.itemResultPair}>
                {entry.label}: {entry.value}{entry.unit ? ` ${entry.unit}` : ""}
              </span>
            ))}
          </div>
        ) : (
          <div className="hs-item-result">{item.result}</div>
        )}
        {item.saveStatus && <span className={styles.rowStatus}>{copy[item.saveStatus]}</span>}
        <div className="hs-item-time">
          {new Date(item.ts).toLocaleString()}
        </div>
      </button>
      <button
        type="button"
        onClick={onDeleteClick}
        className={`modal-close ${styles.itemDeleteBtn}`}
        disabled={item.saveStatus !== "unconfirmed" && !canChange}
        aria-label={`${item.saveStatus === "unconfirmed" ? copy.dismissLocal : copy.delete}: ${item.calcTitle}`}
      >
        <Trash2 size={16} aria-hidden="true" focusable="false" />
      </button>
    </div>
  );
}

const MemoHistoryItem = React.memo(HistoryItem);

function HistorySidebarInner({
  show,
  onClose,
  lang,
  state,
  onReload,
  onRestore,
  onDelete,
  onClearAll,
  isMobile,
}: HistorySidebarProps) {
  const { dialogRef, dialogProps } = useDialog({ open: show, onClose, mountKey: isMobile });

  const historyLabel = uiTranslations.history[lang];
  const clearLabel = uiTranslations.clearAll[lang] || "Clear All";
  const emptyLabel = uiTranslations.noHistory[lang] || "No history";
  const { source, loadStatus, history, changeError, canChange } = state;
  const copy = historyCopy(lang);
  const unconfirmed = history.some((item) => item.saveStatus === "unconfirmed");
  const loadMessage = source === "checking" ? copy.checking : loadStatus === "loading" ? copy.loading : "";
  const problem = changeError === "delete" ? copy.deleteError : changeError === "clear" ? copy.clearError
    : changeError === "tab" ? copy.tabError : loadStatus === "error" ? copy.loadError : "";
  const showReload = source !== "checking" && loadStatus !== "loading" &&
    ((unconfirmed && canChange) || (Boolean(problem) && changeError !== "tab"));
  const feedback = (
    <div className={styles.feedback}>
      {source !== "checking" && <div>{copy[source]}</div>}
      <div role="status">{loadMessage || (loadStatus === "ready" && !history.length ? emptyLabel : "")}</div>
      {problem && <p role="alert">{problem}</p>}
      {unconfirmed && <p>{copy.unconfirmedHelp}</p>}
      {showReload && (
        <button type="button" className={styles.reloadBtn} onClick={onReload}>{copy.retry}</button>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <dialog
        id={MOBILE_HISTORY_ID}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={historyLabel}
        className={styles.bottomSheet}
        {...dialogProps}
      >
        <div className={styles.sheetHeader}>
          <span className={styles.sheetTitle}>{historyLabel}</span>
          <div className={styles.headerActions}>
            <button type="button" className={styles.sheetCloseBtn} onClick={onClose}>
              {copy.close}
            </button>
            {history.length > 0 && (
              <button type="button" className={styles.clearBtn} disabled={!canChange} onClick={onClearAll}>
                {clearLabel}
              </button>
            )}
          </div>
        </div>
        <div className={styles.sheetContent}>
          {feedback}
          {history.map((item) => (
              <div key={item.id} className={styles.sheetItem}>
                <div className={styles.itemContent}>
                  <div className={styles.itemTitle}>{item.calcTitle}</div>
                  {item.results?.length ? (
                    <div className={`${styles.itemResult} ${styles.itemResults}`}>
                      {item.results.map((entry) => (
                        <span key={entry.key} className={styles.itemResultPair}>
                          {entry.label}: {entry.value}{entry.unit ? ` ${entry.unit}` : ""}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className={styles.itemResult}>{item.result}</div>
                  )}
                  {item.saveStatus && <span className={styles.rowStatus}>{copy[item.saveStatus]}</span>}
                  <div className={styles.itemTime}>
                    {new Date(item.ts).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRestore(item)}
                  className={styles.restoreBtn}
                >
                  {copy.restore}
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(item.id)}
                  className={styles.deleteBtn}
                  disabled={item.saveStatus !== "unconfirmed" && !canChange}
                  aria-label={`${item.saveStatus === "unconfirmed" ? copy.dismissLocal : copy.delete}: ${item.calcTitle}`}
                >
                  <Trash2 size={16} aria-hidden="true" focusable="false" />
                </button>
              </div>
          ))}
        </div>
      </dialog>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={historyLabel}
      className={styles.drawer}
      {...dialogProps}
    >
      <div className={styles.drawerInner}>
        <div className={styles.headerRow}>
          <div className={styles.headerTitle}>
            <Clock size={20} aria-hidden="true" focusable="false" />
            {historyLabel}
          </div>
          <div className={styles.headerActions}>
            {history.length > 0 && (
              <button
                className={styles.clearBtn}
                disabled={!canChange}
                onClick={onClearAll}
              >
                {clearLabel}
              </button>
            )}
            <button
              className={`modal-close ${styles.closeBtn}`}
              onClick={onClose}
              aria-label={copy.close}
            >
              <X size={16} aria-hidden="true" focusable="false" />
            </button>
          </div>
        </div>

        <div className={styles.list}>
          {feedback}
          {history.map((item) => (
              <MemoHistoryItem
                key={item.id}
                item={item}
                onRestore={onRestore}
                onDeleteItem={onDelete}
                canChange={canChange}
                copy={copy}
              />
          ))}
        </div>
      </div>
    </dialog>
  );
}

export const HistorySidebar = React.memo(HistorySidebarInner);

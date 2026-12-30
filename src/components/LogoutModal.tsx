"use client";

import React from "react";
import { LogOut, X } from "lucide-react";
import type { Lang } from "@/types/locale";
import styles from "./Sidebar.module.css";
import { useDialog } from "@/hooks/useDialog";

export interface LogoutModalProps {
  show: boolean;
  onClose: () => void;
  onConfirm: () => void;
  lang: Lang;
}

export function LogoutModal({ show, onClose, onConfirm, lang }: LogoutModalProps) {

  const { dialogRef, dialogProps } = useDialog({ open: show, onClose });

return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="logout-modal-title"
      className={styles.modalCard}
      {...dialogProps}
    >
      <button
        type="button"
        className={styles.modalCloseBtn}
        onClick={onClose}
        aria-label={lang === "th" ? "ปิด" : "Close"}
      >
        <X size={18} aria-hidden="true" focusable="false" />
      </button>
      <div className={styles.modalIconWrap}>
        <LogOut size={24} color="var(--error)" aria-hidden="true" focusable="false" />
      </div>
      <h3 id="logout-modal-title" className={styles.modalTitle}>
        {lang === "th" ? "ยืนยันการออกจากระบบ" : "Confirm Sign Out"}
      </h3>
      <p className={styles.modalText}>
        {lang === "th"
          ? "คุณแน่ใจหรือว่าต้องการออกจากระบบบัญชีนี้?"
          : "Are you sure you want to sign out of your account?"}
      </p>
      <div className={styles.modalBtnRow}>
        <button
          type="button"
          onClick={onClose}
          className={styles.cancelBtn}
        >
          {lang === "th" ? "ยกเลิก" : "Cancel"}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={styles.signOutConfirmBtn}
        >
          {lang === "th" ? "ออกจากระบบ" : "Sign Out"}
        </button>
      </div>
    </dialog>
  );
}

import type { Lang } from "@/types/locale";
import type { HistoryItem, HistorySnapshot } from "@/lib/calculator-history-store";

export const MOBILE_HISTORY_ID = "mobile-history-sheet";

export type HistoryItemData = HistoryItem;

export interface HistorySidebarProps {
  show: boolean;
  onClose: () => void;
  lang: Lang;
  state: HistorySnapshot;
  onReload: () => void;
  onRestore: (item: HistoryItemData) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  isMobile?: boolean;
}

export function historyCopy(lang: Lang) {
  return lang === "th" ? {
    account: "ประวัติในบัญชี",
    tab: "ประวัติในแท็บนี้",
    checking: "กำลังตรวจสอบสถานะบัญชี…",
    loading: "กำลังโหลดประวัติ…",
    loadError: "โหลดประวัติไม่ได้ รายการด้านล่างอาจไม่ครบ",
    retry: "โหลดประวัติอีกครั้ง",
    pending: "กำลังบันทึก…",
    unconfirmed: "ยังไม่ยืนยันการบันทึก",
    saveWarning: "ยังยืนยันไม่ได้ว่าบันทึกผลเข้าบัญชีแล้ว",
    unconfirmedHelp: "ยังใช้ผลด้านล่างได้ในหน้านี้ ลองโหลดประวัติอีกครั้งเพื่อตรวจผล ระบบจะไม่ส่งบันทึกซ้ำ",
    deleteError: "ยังยืนยันการลบรายการไม่ได้ ลองโหลดประวัติอีกครั้งเพื่อตรวจสอบ",
    clearError: "ยังยืนยันการล้างประวัติไม่ได้ ลองโหลดประวัติอีกครั้งเพื่อตรวจสอบ",
    tabError: "บันทึกในแท็บไม่ได้ ผลที่แสดงอาจหายเมื่อโหลดหน้าใหม่",
    delete: "ลบ",
    dismissLocal: "นำผลชั่วคราวออกจากหน้านี้",
    restore: "กรอกค่าเดิม",
    close: "ปิดประวัติ",
  } : {
    account: "Account history",
    tab: "History in this tab",
    checking: "Checking account status…",
    loading: "Loading history…",
    loadError: "Couldn't load history. The list below may be incomplete.",
    retry: "Reload history",
    pending: "Saving…",
    unconfirmed: "Save not confirmed",
    saveWarning: "Couldn't confirm that a result was saved to your account.",
    unconfirmedHelp: "You can still reuse the result on this page. Reload history to check your account without resending the save.",
    deleteError: "Couldn't confirm removal of the entry. Reload history to check.",
    clearError: "Couldn't confirm that history was cleared. Reload history to check.",
    tabError: "Couldn't save to this tab. These results may be lost if you reload the page.",
    delete: "Delete",
    dismissLocal: "Remove temporary result from this page",
    restore: "Restore inputs",
    close: "Close history",
  };
}

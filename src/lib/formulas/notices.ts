import type { Translation } from "@/types/formulas";

export const NPV_THREE_PERIOD_SCOPE: Translation = {
  th: "คำนวณกระแสเงินสด 3 งวด (ปี 1–3) เท่านั้น ไม่รองรับกระแสเกิน 3 ปี",
  en: "Sums cash flows for 3 periods (Years 1–3) only; flows beyond Year 3 are not included.",
  jp: "キャッシュフロー3期間（1〜3年目）のみを合計します。4年目以降は含まれません。",
  ch: "仅汇总 3 期现金流（第 1–3 年）；不包含第 3 年之后的现金流。",
  ko: "현금흐름 3개 기간(1~3년)만 합산합니다. 3년 이후 흐름은 포함되지 않습니다.",
};

export const NPV_SINGLE_PERIOD_SCOPE: Translation = {
  th: "คำนวณกระแสเงินสดเดียวที่ปี t เท่านั้น (รุ่นย้อนหลังสำหรับคืนประวัติ)",
  en: "Single cash flow at year t only (legacy lookup kept for history restore).",
  jp: "年 t の単一キャッシュフローのみ（履歴復元用の旧式）。",
  ch: "仅计算第 t 年的单笔现金流（用于历史恢复的旧版）",
  ko: "t년의 단일 현금흐름만 계산합니다(기록 복원용 레거시).",
};

export const DOSAGE_EDUCATIONAL_DISCLAIMER: Translation = {
  th: "เพื่อการศึกษาเท่านั้น — ไม่ใช่คำแนะนำทางการแพทย์ ต้องได้รับการยืนยันจากบุคลากรทางการแพทย์หรือเภสัชกรก่อนใช้กับผู้ป่วยจริง",
  en: "Educational example only — not medical advice. Confirm with a qualified clinician or pharmacist before any real use.",
  jp: "教育目的の例示のみ — 医学的助言ではありません。実際に使用する前に医師または薬剤師に確認してください。",
  ch: "仅供教育示例 — 不构成医疗建议。实际使用前请务必咨询医生或药师。",
  ko: "교육용 예시일 뿐이며 의학적 조언이 아닙니다. 실제 사용 전 반드시 의사 또는 약사와 확인하세요.",
};

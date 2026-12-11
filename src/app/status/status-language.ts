import type { Range } from "./types";

export type StatusLanguage = "th" | "en";

export const statusRanges: Record<StatusLanguage, Record<Range, string>> = {
  en: { "24h": "24H", "7d": "7D", "30d": "30D" },
  th: { "24h": "24 ชม.", "7d": "7 วัน", "30d": "30 วัน" },
};

export function statusText(language: StatusLanguage, thai: string, english: string) {
  return language === "th" ? thai : english;
}

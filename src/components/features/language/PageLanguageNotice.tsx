import type { Lang } from "@/types/locale";

const messages = {
  jp: { tag: "ja", text: "このページは現在、一時的に英語で表示されています。" },
  ch: { tag: "zh", text: "此页面暂时以英语显示。" },
  ko: { tag: "ko", text: "이 페이지는 일시적으로 영어로 표시됩니다." },
} as const;

export function PageLanguageNotice({ language }: { language: Lang }) {
  if (language === "th" || language === "en") return null;
  const { tag, text } = messages[language];
  return <p className="page-language-notice" lang={tag}>{text}</p>;
}

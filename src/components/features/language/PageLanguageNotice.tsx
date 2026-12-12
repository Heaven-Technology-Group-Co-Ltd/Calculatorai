import type { Lang } from "@/types/locale";

const messages = {
  jp: { tag: "ja", text: "このページは英語で表示されます。" },
  ch: { tag: "zh", text: "此页面以英语显示。" },
  ko: { tag: "ko", text: "이 페이지는 영어로 표시됩니다." },
} as const;

export function PageLanguageNotice({ language }: { language: Lang }) {
  if (language === "th" || language === "en") return null;
  const { tag, text } = messages[language];
  return <p className="page-language-notice" lang={tag}>{text}</p>;
}

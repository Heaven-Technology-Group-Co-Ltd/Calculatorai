"use client";

import React, { useRef, useEffect, useCallback, useId, useState } from "react";
import { Globe, ChevronDown, Check } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";
import type { Lang } from "@/types/locale";
import styles from "./LanguageDropdown.module.css";

export interface LanguageDropdownProps {
  lang: Lang;
  setLang: (l: Lang) => void;
  showLangMenu: boolean;
  setShowLangMenu: (show: boolean) => void;
  isHidden: boolean;
}

const langInfo = {
  en: { short: "EN", name: "English", tag: "en", label: "Language" },
  th: { short: "TH", name: "ไทย", tag: "th", label: "ภาษา" },
  jp: { short: "JP", name: "日本語", tag: "ja", label: "言語" },
  ch: { short: "CH", name: "中文", tag: "zh", label: "语言" },
  ko: { short: "KO", name: "한국어", tag: "ko", label: "언어" },
} satisfies Record<Lang, { short: string; name: string; tag: string; label: string }>;

const ALL_LANGS: Lang[] = ["en", "th", "jp", "ch", "ko"];

export function AccountLanguageDropdown() {
  const { language, setLanguage } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.accountPicker}>
      <LanguageDropdown lang={language} setLang={setLanguage} showLangMenu={open} setShowLangMenu={setOpen} isHidden={false} />
    </div>
  );
}

function LanguageDropdownInner({
  lang,
  setLang,
  showLangMenu,
  setShowLangMenu,
  isHidden,
}: LanguageDropdownProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const currentLanguage = langInfo[lang];

  useEffect(() => {
    if (showLangMenu && !isHidden) {
      menuRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    }
  }, [showLangMenu, isHidden]);

  const handleClickOutside = useCallback(
    (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setShowLangMenu(false);
      }
    },
    [setShowLangMenu]
  );

  useEffect(() => {
    if (showLangMenu) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showLangMenu, handleClickOutside]);

  const handleMenuKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setShowLangMenu(false);
        triggerRef.current?.focus();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const options = menuRef.current
        ? Array.from(menuRef.current.querySelectorAll<HTMLButtonElement>('[role="option"]'))
        : [];
      if (options.length === 0) return;
      const current = options.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Home" || e.key === "End") {
        options[e.key === "Home" ? 0 : options.length - 1].focus();
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : -1;
      options[(current + step + options.length) % options.length].focus();
    },
    [setShowLangMenu]
  );

  if (isHidden) return null;

  return (
    <div
      ref={wrapperRef}
      className="lang-dropdown-wrapper"
      onBlur={(event) => {
        if (showLangMenu && !event.currentTarget.contains(event.relatedTarget)) setShowLangMenu(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={`${currentLanguage.label}: ${currentLanguage.name}`}
        className="lang-btn"
        aria-haspopup="listbox"
        aria-expanded={showLangMenu}
        aria-controls={showLangMenu ? menuId : undefined}
        onClick={() => setShowLangMenu(!showLangMenu)}
      >
        <Globe size={16} aria-hidden="true" focusable="false" />
        <span className={styles.languageLabel}>{currentLanguage.short}</span>
        <ChevronDown size={16} className={styles.dropdownChevron} style={{
          transform: showLangMenu ? "rotate(180deg)" : "rotate(0deg)",
        }} aria-hidden="true" focusable="false" />
      </button>

      {showLangMenu && (
        <div
          ref={menuRef}
          id={menuId}
          role="listbox"
          aria-label={currentLanguage.label}
          onKeyDown={handleMenuKeyDown}
          className="lang-dropdown-menu"
        >
          {ALL_LANGS.map(l => (
            <button
              key={l}
              type="button"
              role="option"
              aria-selected={lang === l}
              tabIndex={-1}
              lang={langInfo[l].tag}
              className={`lang-dropdown-item ${lang === l ? "active" : ""}`}
              onClick={() => {
                triggerRef.current?.focus();
                setLang(l);
                setShowLangMenu(false);
              }}
            >
              <span>{langInfo[l].name}</span>
              {lang === l && <Check size={10} className={styles.checkMark} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const LanguageDropdown = React.memo(LanguageDropdownInner);

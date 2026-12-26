"use client";

import React, { useState, useSyncExternalStore } from "react";
import { Search, X } from "lucide-react";
import type { Lang } from "@/types/locale";
import { formulas } from "@/lib/formulas/registry";
import { levels } from "@/lib/math-data";
import styles from "./HomeHero.module.css";
import { uiTranslations } from "@/lib/translations";

const subscribePlatform = () => () => undefined;

function getShortcutLabel() {
  if (typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)) {
    return "⌘K";
  }
  return "Ctrl K";
}

function getServerShortcutLabel() {
  return "Ctrl K";
}

interface HomeHeroProps {
  lang: Lang;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  isMobile?: boolean;
  formulaCount?: number;
  inputRef: React.RefObject<HTMLInputElement | null>;
  activeFilters?: { id: string; label: string; remove: () => void }[];
  clearFilters?: () => void;
  formulasVisible?: boolean;
}

export const HomeHero: React.FC<HomeHeroProps> = ({
  lang,
  searchQuery,
  setSearchQuery,
  isMobile,
  formulaCount = formulas.length,
  inputRef,
  activeFilters = [],
  clearFilters,
  formulasVisible = true,
}) => {
  const isThai = lang === "th";
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const shortcutLabel = useSyncExternalStore(subscribePlatform, getShortcutLabel, getServerShortcutLabel);
  const searchPlaceholder = isThai
    ? "ค้นหาชื่อสูตร หมวดหมู่ หรือนิพจน์…"
    : "Search names, categories, or expressions…";
  const clearSearch = () => {
    setSearchQuery("");
    inputRef.current?.focus();
  };
  const countLabel = isThai ? `พบ ${formulaCount} สูตร`
    : `${formulaCount} ${formulaCount === 1 ? "formula" : "formulas"} found`;
  const clearLabel = isThai ? "ล้างการค้นหาและตัวกรอง" : "Clear search and filters";

  return (
    <section className="hero">
      <h1>
        {isThai
          ? "Calculatorai เครื่องคิดเลขคณิตศาสตร์"
          : "Calculatorai Math Calculator"}
      </h1>
      <p>
        {isThai
          ? "ค้นหาสูตรคณิตศาสตร์และวิทยาศาสตร์ แล้วคำนวณจากค่าของคุณ"
          : "Find a math or science formula and calculate with your own values."}
      </p>
      <div
        className="search-row"
        style={{
          borderColor: isSearchFocused ? "var(--border-gold)" : undefined,
        }}
      >
        <Search size={16} className={styles.searchIcon} aria-hidden="true" focusable="false" />
        <input
          ref={inputRef}
          type="text"
          placeholder={searchPlaceholder}
          aria-label={isThai ? "ค้นหาสูตร" : "Search formulas"}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onFocus={() => setIsSearchFocused(true)}
          onBlur={() => setIsSearchFocused(false)}
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={clearSearch}
            className="search-clear-btn"
            aria-label={isThai ? "ล้างการค้นหา" : "Clear search"}
          >
            <X size={14} />
          </button>
        ) : (
          !isSearchFocused && <kbd className="search-kbd">{shortcutLabel}</kbd>
        )}
      </div>
      {(activeFilters.length > 0 || searchQuery.trim()) && (
        <div className={styles.activeFilters} role="group" aria-label={isThai ? "ตัวกรองที่ใช้อยู่" : "Active filters"}>
          {activeFilters.map(({ id, label, remove }) => (
            <button key={id} type="button" className={styles.filterButton}
              aria-label={isThai ? `ล้างตัวกรอง ${label}` : `Remove filter: ${label}`}
              onClick={() => { remove(); inputRef.current?.focus(); }}
            >
              {label}<X size={14} aria-hidden="true" />
            </button>
          ))}
          {clearFilters && <button type="button" className={styles.filterButton} onClick={clearFilters}>{clearLabel}</button>}
        </div>
      )}
      <div className="hero-stats">
        <div className="hero-stat" role="status" aria-atomic="true">
          <strong>{countLabel}</strong>
          {!formulasVisible && (isThai ? " · ซ่อนรายการอยู่" : " · List hidden")}
        </div>
        <div className="hero-stat">
          <strong>{levels.length}</strong>{" "}
          {isThai ? "ระดับชั้น" : uiTranslations.navLevels[lang]}
        </div>
        <div className="hero-stat">
          <strong>{formulas.length}</strong>{" "}
          {isThai ? "สูตรในคลัง" : "formulas in the catalog"}
        </div>
      </div>
    </section>
  );
};

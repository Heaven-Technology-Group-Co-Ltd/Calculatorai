"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import { authClient } from "@/lib/auth-client";
import { Menu, Eye, EyeOff, Clock, Info, Calculator, Activity } from "lucide-react";
import { departments, levels } from "@/lib/math-data";
import { uiTranslations } from "@/lib/translations";
import type { Lang } from "@/types/locale";
import { useLanguage } from "@/lib/LanguageContext";
import { formulas, getFormulaById } from "@/lib/formulas/registry";
import { formulaHeaderId, FormulaGrid, type FormulaDrafts, type FormulaRestorations } from "@/components/formulas/FormulaGrid";
import { HomeHero } from "@/components/HomeHero";
import { MOBILE_HISTORY_ID, historyCopy } from "@/components/features/history/HistorySidebar.data";
import { HistorySidebar } from "@/components/features/history/HistorySidebar";
import { InfoModal } from "@/components/features/info/InfoModal";
import { LanguageDropdown } from "@/components/features/language/LanguageDropdown";
import { Sidebar } from "@/components/Sidebar";
import { LevelFilter } from "@/components/LevelFilter";
import { ConfirmModal } from "@/components/ConfirmModal";
import pkg from "../../package.json";
import { apiDelete, ClientApiError } from "@/lib/api-client";
import { useHistory } from "@/hooks/useHistory";
import { useResponsiveMenu } from "@/hooks/useResponsiveMenu";
import styles from "./AppShell.module.css";

const MENU_ID = "calculator-navigation";
const MENU_BUTTON_ID = "calculator-navigation-toggle";
const MAIN_ID = "calculator-main";
type RestoreItem = { calcId: string; inputs: Record<string, string> };

export function AppShell() {
  const { language: lang, setLanguage: setLang } = useLanguage();
  const { data: session } = authClient.useSession();
  const sessionUser = session?.user as
    | { id?: string; email?: string | null; name?: string | null; impersonatedBy?: string }
    | undefined;
  const isImpersonating = Boolean(sessionUser?.impersonatedBy);
  const [exitingImpersonation, setExitingImpersonation] = useState(false);
  const [impersonationError, setImpersonationError] = useState<string | null>(null);

  const handleExitImpersonation = useCallback(async () => {
    if (!sessionUser?.id) return;
    setExitingImpersonation(true);
    setImpersonationError(null);
    try {
      await apiDelete(`/api/users/${sessionUser.id}/impersonate`);
      window.location.assign("/dashboard/users");
      return;
    } catch (error) {
      setImpersonationError(error instanceof ClientApiError ? error.message : (lang === "th" ? "ไม่สามารถเชื่อมต่อเครือข่ายได้" : "Network error. Please try again."));
    } finally {
      setExitingImpersonation(false);
    }
  }, [sessionUser, lang]);

  const [search, setSearch] = useState("");
  const [legacyFormulaId, setLegacyFormulaId] = useState<string | null>(null);
  const [activeLevel, setActiveLevel] = useState<string>("all");
  const [activeDepartment, setActiveDepartment] = useState<string>("all");
  const [showFormulas, setShowFormulas] = useState(true);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [confirmedHistory, setConfirmedHistory] = useState<(() => void) | null>(null);
  const [restoration, setRestoration] = useState<FormulaRestorations>({});
  const [drafts, setDrafts] = useState<FormulaDrafts>({});
  const [pendingRestore, setPendingRestore] = useState<RestoreItem | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const { isMobile, open: showSidebar, close: closeSidebar, toggle: toggleSidebar } = useResponsiveMenu({
    panelId: MENU_ID, triggerId: MENU_BUTTON_ID, contentId: MAIN_ID, initialOpen: true,
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(min-width: 901px) and (max-width: 1100px)");
    const update = () => setRailCollapsed(query.matches);
    if (query.matches) update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const handleDesktopRailToggle = useCallback(() => setRailCollapsed((v) => !v), []);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const clearSearchAndFilters = useCallback(() => {
    setSearch("");
    setActiveLevel("all");
    setActiveDepartment("all");
    searchInputRef.current?.focus();
  }, []);
  const historyState = useHistory();
  const { history, addToHistory, deleteItem, clearAll, reloadHistory, canChange, changeError } = historyState;
  const showConfirm = confirmedHistory === clearAll;
  const historyText = historyCopy(lang);
  const historyWarning = changeError === "tab" ? historyText.tabError
    : history.some((item) => item.saveStatus === "unconfirmed") ? historyText.saveWarning : "";

  // Native dialogs own Escape and prevent page shortcuts from stealing focus.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const closeHistory = useCallback(() => setShowHistory(false), []);
  const closeModal = useCallback(() => setShowModal(false), []);
  const closeConfirm = useCallback(() => setConfirmedHistory(null), []);
  const openConfirm = useCallback(() => {
    if (canChange) setConfirmedHistory(() => clearAll);
  }, [canChange, clearAll]);

  // Lock body scroll when mobile sidebar, history drawer, or info modal is open
  useEffect(() => {
    const shouldLock = (isMobile && showSidebar) || showHistory || showModal || showConfirm;
    if (shouldLock) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isMobile, showSidebar, showHistory, showModal, showConfirm]);

  const updateDraft = useCallback((id: string, inputs: Record<string, string>, edited: boolean) => {
    setDrafts(prev => ({ ...prev, [id]: { inputs, edited } }));
  }, []);

  const applyRestoration = useCallback((item: RestoreItem) => {
    setDrafts(prev => {
      if (!prev[item.calcId]) return prev;
      const next = { ...prev };
      delete next[item.calcId];
      return next;
    });
    setRestoration(prev => ({
      ...prev,
      [item.calcId]: {
        revision: (prev[item.calcId]?.revision ?? 0) + 1,
        inputs: item.inputs,
      },
    }));
    setLegacyFormulaId(item.calcId === "fi_npv" ? item.calcId : null);
    setSearch("");
    setActiveLevel("all");
    setActiveDepartment("all");
    setShowFormulas(true);
    setRestoreTarget(item.calcId);
    closeHistory();
  }, [closeHistory]);

  const restoreItem = useCallback((item: RestoreItem) => {
    const formula = getFormulaById(item.calcId);
    if (!formula) return;
    const draft = drafts[item.calcId];
    if (draft?.edited && formula.vars.some(({ id }) =>
      (draft.inputs[id] ?? "") !== (item.inputs[id] ?? "")
    )) {
      setPendingRestore(item);
      return;
    }
    applyRestoration(item);
  }, [applyRestoration, drafts]);

  const cancelRestore = useCallback(() => setPendingRestore(null), []);
  const confirmRestore = useCallback(() => {
    if (!pendingRestore) return;
    cancelRestore();
    applyRestoration(pendingRestore);
  }, [applyRestoration, cancelRestore, pendingRestore]);

  useEffect(() => {
    if (!restoreTarget || showHistory || pendingRestore) return;
    const frame = window.requestAnimationFrame(() => {
      const button = document.getElementById(formulaHeaderId(restoreTarget));
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: "center" });
      setRestoreTarget(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingRestore, restoreTarget, showHistory]);

  const handleClearAll = useCallback(() => {
    if (!showConfirm || !canChange) {
      closeConfirm();
      return;
    }
    clearAll();
    // Discard saved restore inputs without remounting cards with active edits.
    setRestoration(prev => Object.fromEntries(
      Object.entries(prev).map(([id, { revision }]) => [id, { revision, inputs: null }]),
    ));
    closeConfirm();
  }, [canChange, clearAll, closeConfirm, showConfirm]);

  const legacyFormula = legacyFormulaId ? getFormulaById(legacyFormulaId) : undefined;
  const catalog = legacyFormula ? [...formulas.filter((formula) => formula.id !== "biz_npv"), legacyFormula] : formulas;
  const filtered = catalog.filter(c => {
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      (["th", "en", "jp", "ch", "ko"] as const).some(
        l =>
          c.title[l].toLowerCase().includes(q) ||
          c.cat[l].toLowerCase().includes(q)
      ) ||
      (c.fStr?.toLowerCase().includes(q) ?? false);
    const matchLevel = activeLevel === "all" || c.level === activeLevel;
    const matchDept =
      activeDepartment === "all" ||
      (departments.find(d => d.id === activeDepartment)?.subjects ?? []).includes(c.subject);
    return matchSearch && matchLevel && matchDept;
  });

  const selectedLevel = levels.find(({ id }) => id === activeLevel);
  const selectedDepartment = departments.find(({ id }) => id === activeDepartment);
  const activeFilters = [
    ...(selectedLevel ? [{ id: "level", label: selectedLevel.title[lang], remove: () => setActiveLevel("all") }] : []),
    ...(selectedDepartment ? [{ id: "department", label: selectedDepartment.label[lang], remove: () => setActiveDepartment("all") }] : []),
  ];
  const clearLabel = lang === "th" ? "ล้างการค้นหาและตัวกรอง" : "Clear search and filters";

  const homeActive = activeLevel === "all" && activeDepartment === "all" && !search.trim();

  const getBreadcrumb = useCallback(() => {
    const isThai = lang === "th";
    if (search.trim()) {
      return isThai ? `หน้าแรก › ค้นหา "${search.trim()}"` : `Home › Search "${search.trim()}"`;
    }
    if (activeLevel !== "all") {
      const levelNames: Record<string, { th: string; en: string }> = {
        elementary: { th: "ประถมศึกษา", en: "Elementary School" },
        middleSchool: { th: "มัธยมศึกษาตอนต้น", en: "Middle School" },
        highSchool: { th: "มัธยมศึกษาตอนปลาย", en: "High School" },
        university: { th: "มหาวิทยาลัย", en: "University" },
      };
      const lvl = levelNames[activeLevel];
      if (lvl) {
        return isThai ? `หน้าแรก › ${lvl.th}` : `Home › ${lvl.en}`;
      }
    }
    return isThai ? "หน้าแรก › สูตรทั้งหมด" : "Home › All Formulas";
  }, [lang, activeLevel, search]);

  return (
    <div className="appShell">
      <a className={styles.skipLink} href={`#${MAIN_ID}`}>
        {uiTranslations.navSkip[lang]}
      </a>
      {/* Sidebar */}
      <Sidebar
        lang={lang}
        activeLevel={activeLevel}
        setActiveLevel={(level) => { setActiveLevel(level); if (isMobile) closeSidebar(); }}
        activeDepartment={activeDepartment}
        setActiveDepartment={(department) => { setActiveDepartment(department); if (isMobile) closeSidebar(); }}
        departments={departments}
        onShowHistory={() => { if (isMobile) closeSidebar(); setShowHistory(true); }}
        onShowInfo={() => { if (isMobile) closeSidebar(); setShowModal(true); }}
        onCloseSidebar={closeSidebar}
        isOpen={showSidebar}
        isMobile={isMobile}
        panelId={MENU_ID}
        historyCount={history.length}
        onClearHistory={openConfirm}
        collapsed={railCollapsed}
      />

      {/* Main Content Column */}
      <div className="mainContent">
        {isImpersonating && (
          <div className={styles.impersonationBanner} role="status">
            {impersonationError && <span role="alert">{impersonationError}</span>}
            <span className={styles.impersonationText}>
              {lang === "th"
                ? `กำลังใช้งานในฐานะ ${sessionUser?.email ?? sessionUser?.name ?? sessionUser?.id}`
                : `Impersonating ${sessionUser?.email ?? sessionUser?.name ?? sessionUser?.id}`}
            </span>
            <button
              type="button"
              className={styles.impersonationExitBtn}
              onClick={handleExitImpersonation}
              disabled={exitingImpersonation}
            >
              {exitingImpersonation
                ? (lang === "th" ? "กำลังออก..." : "Exiting...")
                : "Exit Impersonation"}
            </button>
          </div>
        )}
        {/* Top Bar (Isolated Mobile vs Desktop) */}
        <div className="topbar">
          {isMobile ? (
            /* Mobile Topbar: Brand on left, Language selector on right. Zero duplicate buttons! */
            <>
              <div className={styles.brandRow}>
                <Calculator size={18} color="var(--primary)" />
                <span className="topbar-mobile-title">Calculatorai</span>
              </div>
              <div className="topbar-right">
                <LanguageDropdown
                  lang={lang}
                  setLang={setLang}
                  showLangMenu={showLangMenu}
                  setShowLangMenu={setShowLangMenu}
                  isHidden={false}
                />
              </div>
            </>
          ) : (
            /* Desktop Topbar: Sidebar Toggle & Dynamic Breadcrumb on left, Language & History on right */
            <>
              <div className={styles.desktopActions}>
                <button
                  className="tb-btn"
                  id={MENU_BUTTON_ID}
                  onClick={() => { if (isMobile) toggleSidebar(); else handleDesktopRailToggle(); }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && showSidebar) {
                      event.preventDefault();
                      closeSidebar();
                    }
                  }}
                  aria-controls={MENU_ID}
                  aria-expanded={showSidebar}
                  title={railCollapsed ? uiTranslations.navMenuShow[lang] : uiTranslations.navMenuHide[lang]}
                >
                  <Menu size={16} />
                  <span>{railCollapsed ? uiTranslations.navMenuShow[lang] : uiTranslations.navMenuHide[lang]}</span>
                </button>
                <button
                  type="button"
                  className="topbar-breadcrumb"
                  onClick={() => { setActiveLevel("all"); setActiveDepartment("all"); setSearch(""); setShowHistory(false); setShowModal(false); }}
                  title={uiTranslations.navHome[lang]}
                >
                  {getBreadcrumb()}
                </button>
              </div>
              <div className="topbar-right">
                <LanguageDropdown
                  lang={lang}
                  setLang={setLang}
                  showLangMenu={showLangMenu}
                  setShowLangMenu={setShowLangMenu}
                  isHidden={false}
                />
                <button
                  className="tb-btn"
                  onClick={() => setShowHistory(true)}
                  aria-label={uiTranslations.navHistory[lang]}
                >
                  <Clock size={14} />
                  <span>{uiTranslations.navHistory[lang]}</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Main scrollable content */}
        <main className="app-wrapper" id={MAIN_ID} tabIndex={-1}>
          <div role="status" className={styles.historyWarning}>
            {historyWarning && (
              <>
                {historyWarning}{" "}
                <button type="button" className="tb-btn" onClick={() => setShowHistory(true)}>{uiTranslations.history[lang]}</button>
              </>
            )}
          </div>
          <HomeHero
            formulaCount={filtered.length}
            lang={lang}
            searchQuery={search}
            setSearchQuery={setSearch}
            inputRef={searchInputRef}
            activeFilters={activeFilters}
            clearFilters={clearSearchAndFilters}
            formulasVisible={showFormulas}
          />

          {isMobile && (
            <div className={styles.mobileLevelFilter}>
              <LevelFilter
                lang={lang}
                activeLevel={activeLevel}
                setActiveLevel={setActiveLevel}
              />
            </div>
          )}

          {showFormulas && (
            <FormulaGrid
              formulas={filtered}
              lang={lang}
              onResult={addToHistory}
              restorationData={restoration}
              drafts={drafts}
              onDraftChange={updateDraft}
              emptyMessage={lang === "th" ? "ไม่พบสูตรที่ตรงกับการค้นหาหรือตัวกรอง" : "No formulas match your search or filters"}
              emptyAction={(Boolean(search.trim()) || activeFilters.length > 0) && (
                <button type="button" className="tb-btn" onClick={clearSearchAndFilters}>{clearLabel}</button>
              )}
            />
          )}

          {/* Single Clean Premium Footer */}
          <div className="footer-premium">
            <div className="footer-left">
              <button
                className="footer-toggle"
                onClick={() => setShowFormulas(!showFormulas)}
              >
                {showFormulas ? <EyeOff size={14} /> : <Eye size={14} />}
                {showFormulas ? uiTranslations.hideFormula[lang] : uiTranslations.showFormula[lang]}
              </button>
              <button className="tb-btn" onClick={() => setShowModal(true)}>
                <Info size={14} />
                <span>{uiTranslations.navAbout[lang]}</span>
              </button>
              <a href="/status" className={`tb-btn ${styles.statusLink}`}>
                <Activity size={14} />
                <span>{uiTranslations.navStatus[lang]}</span>
              </a>
              <div className="footer-credit">
                <span className={styles.footerCreditSpan}>Developed By</span>
                <strong>Heaven Developer Team</strong>
              </div>
              <div className="footer-copyright">© {new Date().getFullYear()} All rights reserved.</div>
            </div>
            <div className="footer-version">Release v{pkg.version}{process.env.NEXT_PUBLIC_CALCULATORAI_BUILD ?? ""}</div>
          </div>
        </main>
      </div>

      {/* History Sidebar (overlay) */}
      <HistorySidebar
        show={showHistory}
        onClose={closeHistory}
        lang={lang}
        state={historyState}
        onReload={reloadHistory}
        onRestore={restoreItem}
        onDelete={deleteItem}
        onClearAll={openConfirm}
        isMobile={isMobile}
      />
      {showModal && <InfoModal show={showModal} onClose={closeModal} lang={lang} />}
      <ConfirmModal
        show={showConfirm || pendingRestore !== null}
        onClose={pendingRestore ? cancelRestore : closeConfirm}
        onConfirm={pendingRestore ? confirmRestore : handleClearAll}
        lang={lang}
        title={pendingRestore ? (lang === "th" ? "แทนค่าที่กำลังกรอก?" : "Replace your current inputs?") : undefined}
        message={pendingRestore ? (lang === "th"
          ? `ค่าที่กำลังกรอกใน ${getFormulaById(pendingRestore.calcId)?.title[lang]} จะถูกแทนด้วยค่าจากประวัติ`
          : `The inputs in ${getFormulaById(pendingRestore.calcId)?.title[lang]} will be replaced with the selected history values.`) : undefined}
        confirmLabel={pendingRestore ? (lang === "th" ? "ใช้ค่าจากประวัติ" : "Use history values") : undefined}
      />

      {/* Mobile Bottom Nav */}
      {isMobile && (
        <nav className="mobileBottomNav">
          <button
            className={`mb-item ${!showHistory && !showModal && !showSidebar && homeActive ? "mb-item-active" : ""}`}
            aria-current={!showHistory && !showModal && !showSidebar && homeActive ? "page" : undefined}
            onClick={() => { setActiveLevel("all"); setActiveDepartment("all"); setSearch(""); setShowHistory(false); setShowModal(false); if (showSidebar) closeSidebar(); }}
          >
            <svg width={20} height={20} className="mb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
            <span>{uiTranslations.navHome[lang]}</span>
          </button>
          <button
            id={MENU_BUTTON_ID}
            className={`mb-item ${showSidebar ? "mb-item-active" : ""}`}
            aria-controls={MENU_ID}
            aria-expanded={showSidebar}
            aria-haspopup="dialog"
            onClick={toggleSidebar}
          >
            <Menu size={20} className="mb-icon" />
            <span>{uiTranslations.navLevels[lang]}</span>
          </button>
          <button
            className={`mb-item ${showHistory ? "mb-item-active" : ""}`}
            aria-controls={MOBILE_HISTORY_ID}
            aria-expanded={showHistory}
            aria-haspopup="dialog"
            aria-current={showHistory ? "page" : undefined}
            onClick={(event) => {
              // Preserve the native dialog's return target even when pointer clicks do not focus buttons.
              event.currentTarget.focus({ preventScroll: true });
              setShowHistory(true);
            }}
          >
            <div className={styles.mobileHistoryIcon}>
              <Clock size={20} className="mb-icon" />
              {history.length > 0 && (
                <span className="mb-badge">{history.length}</span>
              )}
            </div>
            <span>{uiTranslations.navHistory[lang]}</span>
          </button>
          <button
            className={`mb-item ${showModal ? "mb-item-active" : ""}`}
            onClick={() => setShowModal(true)}
            aria-haspopup="dialog"
            aria-expanded={showModal}
            aria-current={showModal ? "page" : undefined}
          >
            <Info size={20} className="mb-icon" />
            <span>{uiTranslations.navInfo[lang]}</span>
          </button>
        </nav>
      )}
    </div>
  );
}

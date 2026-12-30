"use client";

import Link from "next/link";
import { LogOut } from "lucide-react";

import { useCallback, type ReactNode } from "react";
import { useDialog } from "@/hooks/useDialog";
import { useResponsiveMenu } from "@/hooks/useResponsiveMenu";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard,
  TrendingUp,
  DollarSign,
  Users,
  Settings,
  Menu,
  X,
} from "lucide-react";
import { useDashboardContext } from "./DashboardProvider";
import { useDashboardT } from "./i18n/useDashboardT";
import { authClient } from "@/lib/auth-client";
import styles from "./styles/dashboard-shell.module.css";

type TabId = "overview" | "analytics" | "finance" | "users" | "settings";
type PresetRange = "7d" | "30d" | "90d";

interface DashboardShellProps {
  children: ReactNode;
}

const MENU_ID = "dashboard-navigation";
const MENU_BUTTON_ID = "dashboard-navigation-toggle";
const MAIN_ID = "dashboard-main";

export function DashboardShell({ children }: DashboardShellProps) {
  const { activeTab, setActiveTab, dateRange, setDateRange } = useDashboardContext();
  const { t, locale } = useDashboardT();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const adminName = session?.user?.name || "Admin";
  const adminInitial = adminName.charAt(0).toUpperCase();

  const { open: drawerOpen, close: closeDrawer, toggle: toggleDrawer } = useResponsiveMenu({
    panelId: MENU_ID, triggerId: MENU_BUTTON_ID, contentId: MAIN_ID,
  });
  const { dialogRef, dialogProps } = useDialog({ open: drawerOpen, onClose: closeDrawer });
  const navLabel = locale === "th" ? "เมนูผู้ดูแล" : "Dashboard navigation";

  const handleNav = useCallback(
    (tab: TabId) => {
      setActiveTab(tab);
      closeDrawer();
      router.push(`/dashboard/${tab}`);
    },
    [setActiveTab, closeDrawer, router],
  );

  const NAV_ITEMS: { id: TabId; label: string; icon: typeof LayoutDashboard }[] = [
    { id: "overview", label: t("dashboard.nav.overview"), icon: LayoutDashboard },
    { id: "analytics", label: t("dashboard.nav.analytics"), icon: TrendingUp },
    { id: "finance", label: t("dashboard.nav.finance"), icon: DollarSign },
    { id: "users", label: t("dashboard.nav.users"), icon: Users },
    { id: "settings", label: t("dashboard.nav.settings"), icon: Settings },
  ];

  const DATE_OPTIONS: { value: PresetRange; label: string }[] = [
    { value: "7d", label: t("dashboard.filter.last7days") },
    { value: "30d", label: t("dashboard.filter.last30days") },
    { value: "90d", label: t("dashboard.filter.last90days") },
  ];

  const rangeLabel = t("dashboard.filter.dateRange");

  const activeTitle = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? t("dashboard.nav.overview");

  // ── Shared nav list (used by sidebar + drawer) ──
  const navList = (
    <>
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const isActive = activeTab === item.id;
        return (
          <button
            key={item.id}
            className={`${styles.navItem}${isActive ? ` ${styles.navItemActive}` : ""}`}
            aria-current={isActive ? "page" : undefined}
            onClick={() => handleNav(item.id)}
            title={item.label}
          >
            <Icon className={styles.navIcon} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </>
  );

  return (
    <div className={styles.layout}>
      {/* ── Desktop sidebar ── */}
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <div className={styles.brandIcon}>π</div>
          <div>
            <div className={styles.brandText}>Math Calc</div>
            <div className={styles.brandSub}>Premium Dashboard</div>
          </div>
        </div>

        {navList}

        <div className={styles.sidebarFooter}>
          <div className={styles.userRow}>
            <div className={styles.userAvatar}>{adminInitial}</div>
            <div className={styles.navContent}>
              <div className={styles.userName} title={adminName}>{adminName}</div>
              <div className={styles.userRole}>Administrator</div>
            </div>
            <Link
              href="/"
              title="Exit to Calculator"
              className={styles.exitLink}
            >
              <LogOut size={16} />
            </Link>
          </div>
        </div>
      </aside>

      {/* ── Mobile drawer ── */}
      <dialog id={MENU_ID} ref={dialogRef} aria-label={navLabel} className={styles.drawer} {...dialogProps}>
        <div className={styles.drawerHeader}>
          <div className={styles.brand}>
            <div className={styles.brandIcon}>π</div>
            <div>
              <div className={styles.brandText}>Math Calc</div>
              <div className={styles.brandSub}>Premium Dashboard</div>
            </div>
          </div>
          <button
            className={styles.drawerClose}
            onClick={closeDrawer}
            aria-label={locale === "th" ? "ปิดเมนู" : "Close menu"}
          >
            <X size={18} />
          </button>
        </div>

        {navList}

        <div className={styles.sidebarFooter}>
          <div className={styles.userRow}>
            <div className={styles.userAvatar}>{adminInitial}</div>
            <div className={styles.navContent}>
              <div className={styles.userName} title={adminName}>{adminName}</div>
              <div className={styles.userRole}>Administrator</div>
            </div>
            <Link
              href="/"
              title="Exit to Calculator"
              className={styles.exitLink}
            >
              <LogOut size={16} />
            </Link>
          </div>
        </div>
      </dialog>

      {/* ── Main area ── */}
      <div className={styles.main}>
        {/* Topbar */}
        <header className={styles.topbar}>
          <button
            className={styles.hamburger}
            id={MENU_BUTTON_ID}
            onClick={toggleDrawer}
            aria-label={locale === "th" ? "เปิดเมนู" : "Open menu"}
            aria-controls={MENU_ID}
            aria-expanded={drawerOpen}
            aria-haspopup="dialog"
          >
            <Menu size={20} />
          </button>

          <span className={styles.pageTitle} title={activeTitle}>{activeTitle}</span>

          <div className={styles.topbarActions}>
            {/* Date range pills */}
            <div className={styles.datePills} role="group" aria-label={rangeLabel}>
              {DATE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  className={`${styles.datePill}${dateRange === opt.value ? ` ${styles.datePillActive}` : ""}`}
                  type="button"
                  aria-pressed={dateRange === opt.value}
                  onClick={() => setDateRange(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <select
              className={styles.dateSelect}
              aria-label={rangeLabel}
              value={dateRange}
              onChange={(event) => {
                const option = DATE_OPTIONS.find((opt) => opt.value === event.currentTarget.value);
                if (option) setDateRange(option.value);
              }}
            >
              {dateRange === "custom" && (
                <option value="custom" disabled>{t("dashboard.filter.custom")}</option>
              )}
              {DATE_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </div>
        </header>

        {/* Content */}
        <main className={styles.content} id={MAIN_ID} tabIndex={-1}>{children}</main>
      </div>

      {/* ── Mobile bottom nav ── */}
      <nav className={styles.bottomNav}>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              className={`${styles.bottomNavItem}${isActive ? ` ${styles.bottomNavItemActive}` : ""}`}
              aria-current={isActive ? "page" : undefined}
              onClick={() => handleNav(item.id)}
              title={item.label}
            >
              <Icon size={18} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

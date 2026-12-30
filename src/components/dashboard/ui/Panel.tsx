"use client";

import { type ReactNode } from "react";
import styles from "../styles/dashboard-blocks.module.css";

interface PanelProps {
  children: ReactNode;
  variant?: "glass" | "solid" | "outlined";
  padding?: "sm" | "md" | "lg";
  hover?: boolean;
  className?: string;
}

const PANEL_VARIANT_CLASS: Record<NonNullable<PanelProps["variant"]>, string> = {
  glass: styles.panel_glass,
  solid: styles.panel_solid,
  outlined: styles.panel_outlined,
};

const PANEL_PADDING_CLASS: Record<NonNullable<PanelProps["padding"]>, string> = {
  sm: styles.panel_pad_sm,
  md: styles.panel_pad_md,
  lg: styles.panel_pad_lg,
};

export function Panel({
  children,
  variant = "glass",
  padding = "md",
  hover = false,
  className = "",
}: PanelProps) {
  const cls = [
    styles.panel,
    PANEL_VARIANT_CLASS[variant],
    PANEL_PADDING_CLASS[padding],
    hover ? styles.panel_hover : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return <div className={cls}>{children}</div>;
}

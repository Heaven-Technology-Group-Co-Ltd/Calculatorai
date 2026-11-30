import type { AnchorHTMLAttributes, ReactNode } from "react";

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children?: ReactNode };

// Tauri has no client router; anchors are enough for the borrowed calculator UI.
export default function Link({ href, children, ...rest }: LinkProps) {
  return <a href={href} {...rest}>{children}</a>;
}

type Router = { push: (href: string) => void; replace: (href: string) => void; back: () => void; refresh: () => void };

const noopRouter: Router = {
  push: (href) => { window.location.href = href; },
  replace: (href) => { window.location.replace(href); },
  back: () => window.history.back(),
  refresh: () => window.location.reload(),
};

export function useRouter(): Router { return noopRouter; }
export function usePathname(): string { return "/"; }
export function useSearchParams(): URLSearchParams { return new URLSearchParams(window.location.search); }

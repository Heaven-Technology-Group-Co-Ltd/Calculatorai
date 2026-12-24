export const regions = ["apac-se", "apac-ne", "apac", "oc", "wnam", "enam", "weur", "eeur"] as const;
export type Region = typeof regions[number];
export type Station = Region | "publisher";
export const stations: Station[] = ["publisher", ...regions];
export const qa = "https://bbsqdzlzusljoglencmn.supabase.co";
export const candidate = "https://calculatorai-staging-p32.fzaza555gg.workers.dev";
export const baseline = "https://calculatorai-staging-p31-shared.fzaza555gg.workers.dev";
export const week = 7 * 86400000;
export const interval = 300000;

export interface Bindings {
  QA_ORIGIN: string;
  QA_PUBLISHABLE_KEY: string;
  LAB_TOKEN: string;
  LAB: {
    idFromName(name: string): unknown;
    get(id: unknown, options: { locationHint: Region }): { fetch(url: string, init?: RequestInit): Promise<Response> };
  };
}

export function station(env: Bindings, name: Station, replica = false) {
  const id = env.LAB.idFromName((replica ? "copy/" : "clock/") + name);
  return env.LAB.get(id, { locationHint: name === "publisher" ? "apac-se" : name });
}

const colos: Record<Region, string[]> = {
  "apac-se": ["BKK", "SIN", "KUL", "CGK", "MNL", "SGN", "HAN", "HKT", "CNX", "PNH"],
  "apac-ne": ["NRT", "KIX", "HND", "ICN", "TPE", "FUK", "HKG", "ITM"],
  apac: ["BOM", "DEL", "MAA", "BLR", "HYD", "CCU", "DAC"],
  oc: ["SYD", "MEL", "AKL", "PER", "BNE"],
  wnam: ["SEA", "LAX", "PDX", "SJC", "SFO", "YVR", "DEN", "PHX", "LAS"],
  enam: ["IAD", "ORD", "MSP", "ATL", "DFW", "EWR", "YYZ", "MIA", "BOS"],
  weur: ["LHR", "CDG", "AMS", "DUB", "MAD", "LIS"],
  eeur: ["FRA", "WAW", "PRG", "VIE", "OTP", "HEL", "ARN"],
};

const byContinent: Record<string, Region> = { AS: "apac", OC: "oc", EU: "weur", NA: "enam", SA: "enam", AF: "weur" };

export function nearest(colo: string, continent: string): Region {
  return regions.find(region => colos[region].includes(colo)) ?? byContinent[continent] ?? "enam";
}

export interface Run { start: number; name: Station }
export function schedule(run: Run, now: number) {
  const publishing = run.name === "publisher";
  const step = publishing ? 60000 : interval;
  const first = run.start + (publishing ? -15000 : regions.indexOf(run.name as Region) * 33000);
  const index = Math.floor((now - first) / step);
  const due = first + index * step;
  const next = index < 0 ? first : due + step;
  const end = run.start + week;
  return { index, due, execute: index >= 0 && now < end, next: next < end ? next : null };
}

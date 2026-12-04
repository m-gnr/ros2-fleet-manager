import { useSyncExternalStore } from "react";
import { z } from "zod";

/**
 * Panel preferences (C5 Settings tab, approved 4 Dec 2026). Browser-local only: nothing here reaches the
 * Fleet Manager, the fleet config or another browser. Invalid or older stored values fall back to defaults.
 */
export const SETTINGS_KEY = "fleet-c5-settings";
export const sideTabIds = ["summary", "tasks", "robots", "stations", "system", "ros", "setup", "settings"] as const;

const schema = z.object({
  version: z.literal(1),
  language: z.enum(["tr", "en"]),
  theme: z.enum(["light", "dark", "system"]),
  density: z.enum(["comfortable", "compact"]),
  reduceMotion: z.boolean(),
  scene: z.object({
    labels: z.boolean(),
    plans: z.boolean(),
    trails: z.boolean(),
    costmap: z.boolean(),
    follow: z.boolean(),
    lowPower: z.boolean(),
  }),
  startTab: z.enum(sideTabIds),
  composerOpen: z.boolean(),
});
export type Settings = z.infer<typeof schema>;

// Defaults keep today's behaviour: Turkish, system theme, all route layers on, costmap off, composer closed.
export const defaults: Settings = {
  version: 1, language: "tr", theme: "system", density: "comfortable", reduceMotion: false,
  scene: { labels: true, plans: true, trails: true, costmap: false, follow: false, lowPower: false },
  startTab: "summary", composerOpen: false,
};

function read(): Settings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (raw === null) return defaults;
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : defaults;
  } catch {
    return defaults;
  }
}

let current: Settings = typeof window === "undefined" ? defaults : read();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

export function getSettings() { return current; }

export function updateSettings(change: (value: Settings) => Settings) {
  const next = schema.safeParse(change(current));
  if (!next.success) return;
  current = next.data;
  try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(current)); } catch { /* private mode: keep in memory */ }
  emit();
}

export function resetSettings() {
  current = defaults;
  try { window.localStorage.removeItem(SETTINGS_KEY); } catch { /* ignore */ }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab of the same panel changed its preferences.
  const onStorage = (event: StorageEvent) => {
    if (event.key === SETTINGS_KEY || event.key === null) { current = read(); emit(); }
  };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

export function useSettings() {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

/** Root attributes read by styles.css; the 3D scene keeps its own lighting in either theme. */
export function applyDocumentSettings(settings: Settings, prefersDark: boolean) {
  const root = document.documentElement;
  root.lang = settings.language;
  root.dataset.theme = settings.theme === "system" ? (prefersDark ? "dark" : "light") : settings.theme;
  root.dataset.density = settings.density;
  if (settings.reduceMotion) root.dataset.motion = "reduce";
  else delete root.dataset.motion;
}

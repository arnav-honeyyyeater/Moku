"use client";

import { useSyncExternalStore } from "react";
import { appearanceKey, type Appearance } from "@/lib/moku/appearance";

function subscribe(listener: () => void) {
  window.addEventListener(appearanceKey, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(appearanceKey, listener);
    window.removeEventListener("storage", listener);
  };
}

function snapshot() {
  const choice = document.documentElement.dataset.appearance;
  return choice === "light" || choice === "obsidian" ? choice : "system";
}

export function AppearanceControl({ compact = false }: { compact?: boolean }) {
  const value = useSyncExternalStore<Appearance>(subscribe, snapshot, () => "system");
  return (
    <label className={compact ? "moku-appearance moku-appearance--compact" : "moku-appearance"}>
      <span className={compact ? "sr-only" : undefined}>Appearance</span>
      <select className="moku-input" value={value} onChange={(event) => {
        const next = event.currentTarget.value;
        const root = document.documentElement;
        root.dataset.appearance = next;
        root.dataset.themeTransition = "true";
        try { localStorage.setItem(appearanceKey, next); } catch { /* Apply to this tab. */ }
        window.dispatchEvent(new Event(appearanceKey));
      }}>
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="obsidian">Obsidian</option>
      </select>
    </label>
  );
}

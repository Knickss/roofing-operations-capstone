"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useTheme } from "next-themes";
import { DEFAULT_USER_PREFERENCES, type UserPreferences } from "@/lib/user-preferences";
import { getApiErrorMessage } from "@/lib/fetch-json";

type PreferencesContextValue = {
  preferences: UserPreferences;
  saving: boolean;
  refreshPreferences: (signal?: AbortSignal) => Promise<void>;
  savePreferences: (patch: Partial<UserPreferences>) => Promise<UserPreferences>;
};

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function UserPreferencesProvider({ initialPreferences, children }: { initialPreferences: UserPreferences; children: ReactNode }) {
  const [preferences, setPreferences] = useState(initialPreferences);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const revision = useRef(0);
  const { setTheme } = useTheme();

  useEffect(() => { setTheme(preferences.appearance); }, [preferences.appearance, setTheme]);

  const savePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    if (inFlight.current) throw new Error("Please wait for your preferences to finish saving.");
    inFlight.current = true;
    revision.current += 1;
    setSaving(true);
    try {
      const response = await fetch("/api/account/preferences", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
      });
      const data = await response.json();
      if (!response.ok || !data.preferences) throw new Error(getApiErrorMessage(data, "Unable to save your preferences."));
      const saved = data.preferences as UserPreferences;
      setPreferences(saved);
      return saved;
    } finally { inFlight.current = false; setSaving(false); }
  }, []);

  const refreshPreferences = useCallback(async (signal?: AbortSignal) => {
    if (inFlight.current) throw new Error("Please wait for your preferences to finish saving.");
    const requestedRevision = ++revision.current;
    const response = await fetch("/api/account/preferences", { cache: "no-store", signal });
    const data = await response.json();
    if (!response.ok || !data.preferences) throw new Error(getApiErrorMessage(data, "Unable to refresh your preferences."));
    if (!signal?.aborted && !inFlight.current && requestedRevision === revision.current) setPreferences(data.preferences as UserPreferences);
  }, []);

  // Re-read on returning to a tab/device so account preferences stay current.
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void refreshPreferences(controller.signal).catch(() => { /* Keep the last confirmed preferences. */ });
      }
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, [refreshPreferences]);

  return <PreferencesContext.Provider value={{ preferences, saving, savePreferences, refreshPreferences }}>{children}</PreferencesContext.Provider>;
}

export function useUserPreferences() {
  const context = useContext(PreferencesContext);
  return context?.preferences ?? DEFAULT_USER_PREFERENCES;
}

export function usePreferenceSettings() {
  const context = useOptionalPreferenceSettings();
  if (!context) throw new Error("Preference controls must be used within UserPreferencesProvider.");
  return context;
}

export function useOptionalPreferenceSettings() { return useContext(PreferencesContext); }

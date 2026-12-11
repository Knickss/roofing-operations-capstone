"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { BusinessRules } from "@/lib/business-settings/rules";

const BusinessRulesContext = createContext<BusinessRules | null>(null);

export function BusinessRulesProvider({ rules, children }: { rules: BusinessRules | null; children: ReactNode }) {
  return <BusinessRulesContext.Provider value={rules}>{children}</BusinessRulesContext.Provider>;
}

export function useBusinessRules() { return useContext(BusinessRulesContext); }

"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";

const LanguageContext = createContext<AppLanguage>(DEFAULT_APP_LANGUAGE);

export function LanguageProvider({
  language,
  children,
}: {
  language: AppLanguage;
  children: ReactNode;
}) {
  return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): AppLanguage {
  return useContext(LanguageContext);
}

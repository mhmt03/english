import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { getSetting, setSetting } from '@/database/db';
import {
  DEFAULT_LANGUAGE_CODE,
  getLanguageByCode,
  LearningLanguage,
} from '@/constants/languages';

export const SETTING_LEARNING_LANGUAGE = 'learning_language';

interface LanguageContextValue {
  language: LearningLanguage;
  setLanguageCode: (code: string) => Promise<void>;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: getLanguageByCode(DEFAULT_LANGUAGE_CODE),
  setLanguageCode: async () => {},
});

export function AppLanguageProvider({ children }: { children: React.ReactNode }) {
  const [languageCode, setLanguageCodeState] = useState<string>(DEFAULT_LANGUAGE_CODE);

  useEffect(() => {
    let mounted = true;
    getSetting(SETTING_LEARNING_LANGUAGE).then((raw) => {
      if (!mounted || !raw) return;
      setLanguageCodeState(getLanguageByCode(raw).code);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const setLanguageCode = useCallback(async (code: string) => {
    const resolved = getLanguageByCode(code).code;
    setLanguageCodeState(resolved);
    await setSetting(SETTING_LEARNING_LANGUAGE, resolved);
  }, []);

  const language = useMemo(() => getLanguageByCode(languageCode), [languageCode]);

  const value = useMemo(
    () => ({ language, setLanguageCode }),
    [language, setLanguageCode]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useAppLanguage() {
  return useContext(LanguageContext);
}

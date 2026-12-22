export interface LearningLanguage {
  code: string;
  name: string;
  short: string;
  aiName: string;
  speechLang: string;
}

export const LEARNING_LANGUAGES: LearningLanguage[] = [
  { code: 'en', name: 'İngilizce', short: 'İng', aiName: 'English', speechLang: 'en-US' },
  { code: 'es', name: 'İspanyolca', short: 'İsp', aiName: 'Spanish', speechLang: 'es-ES' },
  { code: 'de', name: 'Almanca', short: 'Alm', aiName: 'German', speechLang: 'de-DE' },
  { code: 'fr', name: 'Fransızca', short: 'Fra', aiName: 'French', speechLang: 'fr-FR' },
  { code: 'it', name: 'İtalyanca', short: 'İta', aiName: 'Italian', speechLang: 'it-IT' },
  { code: 'pt', name: 'Portekizce', short: 'Por', aiName: 'Portuguese', speechLang: 'pt-PT' },
  { code: 'ru', name: 'Rusça', short: 'Rus', aiName: 'Russian', speechLang: 'ru-RU' },
  { code: 'ar', name: 'Arapça', short: 'Arp', aiName: 'Arabic', speechLang: 'ar-SA' },
];

export const DEFAULT_LANGUAGE_CODE = 'en';

export function getLanguageByCode(code?: string | null): LearningLanguage {
  return LEARNING_LANGUAGES.find((l) => l.code === code) || LEARNING_LANGUAGES[0];
}

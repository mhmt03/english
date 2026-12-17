// types/index.ts

// Veritabanındaki "words" (Kelimeler) tablosu için kullanacağımız Veri Modeli
export interface WordType {
    id?: number;
    ingilizceKelime: string;
    ingilizceOrnekCumle: string;
    turkceKarsiligi: string;
    ornekCumleTurkcesi: string;
    eklenmeTarihi: string;
    listemdeMi: boolean;
    ustalikSeviyesi?: number; // 0: Yeni, 1: Öğreniliyor, 2: Tekrar, 3: Öğrenildi
    dogruSayisi?: number;
    yanlisSayisi?: number;
    sonTekrarTarihi?: string;
}

export type AiProviderType = 'free' | 'gemini' | 'openai';

export interface AiModelOption {
    id: string;
    displayName: string;
    description?: string;
}

export interface TestSessionType {
    id?: number;
    tarih: string;
    yon: 'en-tr' | 'tr-en';
    toplamSoru: number;
    dogruSayisi: number;
    yanlisSayisi: number;
}

export type ReaderTranslateMode = 'google' | 'ai';

export type ReaderViewMode = 'paged' | 'scroll';

export interface ReaderDocumentType {
    id?: number;
    dosyaAdi: string;
    icerik: string;
    sonSayfa: number;
    guncellemeTarihi: string;
}

export interface ReaderBookmarkType {
    id?: number;
    documentId: number;
    sayfaNo: number;
    notMetni?: string;
    eklenmeTarihi: string;
}

export interface ReaderPreferences {
    fontSize: number;
    fontColor: string;
    bgColor: string;
    highlightWords: boolean;
    highlightColor?: string;
}

export interface OnlineExampleItem {
    english: string;
    turkish: string;
    source: string;
}

export interface OnlineExampleResult {
    phonetic?: string;
    partOfSpeech?: string;
    memoryTip?: string;
    examples: OnlineExampleItem[];
}

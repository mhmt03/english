// database/db.ts

import * as SQLite from 'expo-sqlite';
import { ReaderBookmarkType, ReaderDocumentType, TestSessionType, WordType } from '../types';

/*
  AÇIKLAMA:
  Bu dosya tamamen veritabanı (SQLite) işlemlerini modüler hale getirmek için kullanılmıştır.
  Bu sayede diğer dosyalarda (UI tarafında) karmaşık SQL sorguları yazmak yerine buradaki fonksiyonları çağıracağız.
  "expo-sqlite" kütüphanesi kullanılıyor. Son sürümlerde SQLite.openDatabaseSync(dbName) kullanımı tercih edilmektedir.
*/

// Veritabanı adını tanımlayalım
const DB_NAME = 'englishwork.db';

// Veritabanı bağlantısı. .openDatabaseSync() metodu eşzamanlı (synchronous) bir veritabanı objesi döndürür.
const db = SQLite.openDatabaseSync(DB_NAME);

/**
 * Veritabanını başlatan ve gerekliyse tabloyu oluşturan fonksiyon
 */
export const initDB = async () => {
    try {
        // execAsync ile SQL sorgusunu çalıştırıyoruz.
        // IF NOT EXISTS: Tablo zaten varsa bir daha oluşturmaz.
        // Performans için WAL modu, bellek içi geçici depolama ve indeksler
        await db.execAsync(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA temp_store = MEMORY;
            CREATE TABLE IF NOT EXISTS words (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ingilizceKelime TEXT NOT NULL,
                ingilizceOrnekCumle TEXT,
                turkceKarsiligi TEXT NOT NULL,
                ornekCumleTurkcesi TEXT,
                eklenmeTarihi TEXT,
                listemdeMi INTEGER DEFAULT 0,
                ustalikSeviyesi INTEGER DEFAULT 0,
                dogruSayisi INTEGER DEFAULT 0,
                yanlisSayisi INTEGER DEFAULT 0,
                sonTekrarTarihi TEXT
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT
            );
            CREATE TABLE IF NOT EXISTS test_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tarih TEXT NOT NULL,
                yon TEXT NOT NULL,
                toplamSoru INTEGER NOT NULL,
                dogruSayisi INTEGER NOT NULL,
                yanlisSayisi INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reader_documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                dosyaAdi TEXT NOT NULL,
                icerik TEXT NOT NULL,
                sonSayfa INTEGER DEFAULT 1,
                guncellemeTarihi TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reader_bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                documentId INTEGER NOT NULL,
                sayfaNo INTEGER NOT NULL,
                notMetni TEXT,
                eklenmeTarihi TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS IX_words_listemde ON words (listemdeMi);
            CREATE INDEX IF NOT EXISTS IX_words_ustalik ON words (ustalikSeviyesi);
            CREATE INDEX IF NOT EXISTS IX_bookmarks_doc ON reader_bookmarks (documentId);
        `);
        // Mevcut veritabanları için eksik sütunları güvenle ekle
        const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(words)');
        const colNames = new Set(cols.map((c) => c.name));
        if (!colNames.has('ustalikSeviyesi')) {
            await db.execAsync('ALTER TABLE words ADD COLUMN ustalikSeviyesi INTEGER DEFAULT 0;');
        }
        if (!colNames.has('dogruSayisi')) {
            await db.execAsync('ALTER TABLE words ADD COLUMN dogruSayisi INTEGER DEFAULT 0;');
        }
        if (!colNames.has('yanlisSayisi')) {
            await db.execAsync('ALTER TABLE words ADD COLUMN yanlisSayisi INTEGER DEFAULT 0;');
        }
        if (!colNames.has('sonTekrarTarihi')) {
            await db.execAsync('ALTER TABLE words ADD COLUMN sonTekrarTarihi TEXT;');
        }
        console.log("Veritabanı ve tablo başarıyla oluşturuldu.");
    } catch (error) {
        console.error("Veritabanı oluşturulurken hata:", error);
    }
};

/**
 * Yeni bir kelime ekleme fonksiyonu
 * @param word Eklenecek kelime objesi
 */
export const insertWord = async (word: WordType) => {
    try {
        // runAsync: Parametreli SQL sorgularını çalıştırmak için kullanılır ("?" işaretleri parametre yerleridir)
        // Böylece SQL Injection (kötü niyetli kod çalıştırma) saldırılarına karşı güvenli hale gelir.
        const result = await db.runAsync(
            `INSERT INTO words (ingilizceKelime, ingilizceOrnekCumle, turkceKarsiligi, ornekCumleTurkcesi, eklenmeTarihi, listemdeMi, ustalikSeviyesi, dogruSayisi, yanlisSayisi, sonTekrarTarihi) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                word.ingilizceKelime,
                word.ingilizceOrnekCumle,
                word.turkceKarsiligi,
                word.ornekCumleTurkcesi,
                word.eklenmeTarihi,
                word.listemdeMi ? 1 : 0, // Veritabanında boolean yerine 1 ve 0 olarak tutuyoruz
                word.ustalikSeviyesi ?? 0,
                word.dogruSayisi ?? 0,
                word.yanlisSayisi ?? 0,
                word.sonTekrarTarihi ?? null,
            ]
        );
        return result.lastInsertRowId; // Eklenen satırın ID'sini döndürür
    } catch (error) {
        console.error("Kelime eklenirken hata:", error);
        throw error;
    }
};

/**
 * Veritabanındaki kelimeleri getirme (Tümünü, veya sadece 'Listemdekiler', veya belirli sırayla)
 * @param orderBy Sıralama şekli ('alfabetik', 'sirayla', 'karisik')
 * @param filterListemdeMi Sadece listemde olanları getir (true ise listemdeMi=1 olanları getir)
 */
export const getWords = async (
    orderBy: 'alfabetik' | 'sirayla' | 'karisik' | 'oncelik' = 'sirayla',
    filterMode: boolean | 'tumu' | 'listemdekiler' | 'ogrenilmemis' | 'ogrenilen' = false
): Promise<WordType[]> => {
    try {
        let query = "SELECT * FROM words";

        if (filterMode === true || filterMode === 'listemdekiler') {
            query += " WHERE listemdeMi = 1";
        } else if (filterMode === 'ogrenilmemis') {
            query += " WHERE COALESCE(ustalikSeviyesi, 0) < 3";
        } else if (filterMode === 'ogrenilen') {
            query += " WHERE COALESCE(ustalikSeviyesi, 0) >= 3";
        }

        if (orderBy === 'alfabetik') {
            query += " ORDER BY ingilizceKelime ASC";
        } else if (orderBy === 'karisik') {
            query += " ORDER BY RANDOM()";
        } else if (orderBy === 'oncelik') {
            query += " ORDER BY COALESCE(ustalikSeviyesi, 0) ASC, COALESCE(yanlisSayisi, 0) DESC, id ASC";
        } else {
            query += " ORDER BY id ASC";
        }

        const allRows = await db.getAllAsync<any>(query);

        const mappedRows: WordType[] = allRows.map(row => ({
            ...row,
            listemdeMi: row.listemdeMi === 1,
            ustalikSeviyesi: row.ustalikSeviyesi ?? 0,
            dogruSayisi: row.dogruSayisi ?? 0,
            yanlisSayisi: row.yanlisSayisi ?? 0,
            sonTekrarTarihi: row.sonTekrarTarihi ?? ''
        }));

        return mappedRows;
    } catch (error) {
        console.error("Kelimeler getirilirken hata:", error);
        return [];
    }
};

/**
 * Kelime güncelleme işlemi
 * @param id Güncellenecek kelimenin ID'si
 * @param word Güncellenecek yeni veriler
 */
export const updateWord = async (id: number, word: WordType) => {
    try {
        await db.runAsync(
            `UPDATE words SET 
                ingilizceKelime = ?, 
                ingilizceOrnekCumle = ?, 
                turkceKarsiligi = ?, 
                ornekCumleTurkcesi = ?, 
                listemdeMi = ? 
             WHERE id = ?`,
            [
                word.ingilizceKelime,
                word.ingilizceOrnekCumle,
                word.turkceKarsiligi,
                word.ornekCumleTurkcesi,
                word.listemdeMi ? 1 : 0,
                id
            ]
        );
    } catch (error) {
        console.error("Kelime güncellenirken hata:", error);
        throw error;
    }
};

/**
 * Kelime Silme fonksiyonu
 * @param id Silinecek kelimenin ID'si
 */
export const deleteWord = async (id: number) => {
    try {
        await db.runAsync("DELETE FROM words WHERE id = ?", [id]);
    } catch (error) {
        console.error("Kelime silinirken hata:", error);
        throw error;
    }
};

/**
 * "Bilmediklerime Ekle" butonu için listemdeMi durumunu değiştirme
 * @param id Kelime ID'si
 * @param listemdeMi Yeni durum (true / false)
 */
export const toggleListemdeMi = async (id: number, listemdeMi: boolean) => {
    try {
        await db.runAsync("UPDATE words SET listemdeMi = ? WHERE id = ?", [listemdeMi ? 1 : 0, id]);
    } catch (error) {
        console.error("ListemdeMi güncellenirken hata:", error);
        throw error;
    }
};

export const recordWordReview = async (
    id: number,
    known: boolean,
    markLearnedImmediately = false
) => {
    const row = await db.getFirstAsync<any>(
        "SELECT ustalikSeviyesi, dogruSayisi, yanlisSayisi, listemdeMi FROM words WHERE id = ?",
        [id]
    );
    const curLevel = Number(row?.ustalikSeviyesi ?? 0);
    const curDogru = Number(row?.dogruSayisi ?? 0);
    const curYanlis = Number(row?.yanlisSayisi ?? 0);

    const nextLevel = known
        ? markLearnedImmediately
            ? 3
            : Math.min(3, curLevel + 1)
        : Math.max(0, curLevel - 1);
    const nextDogru = known ? curDogru + 1 : curDogru;
    const nextYanlis = known ? curYanlis : curYanlis + 1;
    const nextListemdeMi = known ? (nextLevel >= 3 ? 0 : row?.listemdeMi ?? 0) : 1;
    const now = new Date().toISOString();

    await db.runAsync(
        `UPDATE words SET ustalikSeviyesi = ?, dogruSayisi = ?, yanlisSayisi = ?, listemdeMi = ?, sonTekrarTarihi = ? WHERE id = ?`,
        [nextLevel, nextDogru, nextYanlis, nextListemdeMi, now, id]
    );

    return {
        ustalikSeviyesi: nextLevel,
        dogruSayisi: nextDogru,
        yanlisSayisi: nextYanlis,
        listemdeMi: nextListemdeMi === 1,
        sonTekrarTarihi: now,
    };
};

export const updateWordExamples = async (id: number, ingilizceOrnekCumle: string, ornekCumleTurkcesi: string) => {
    await db.runAsync(
        "UPDATE words SET ingilizceOrnekCumle = ?, ornekCumleTurkcesi = ? WHERE id = ?",
        [ingilizceOrnekCumle, ornekCumleTurkcesi, id]
    );
};

export const resetAllProgress = async () => {
    await db.execAsync("UPDATE words SET ustalikSeviyesi = 0, dogruSayisi = 0, yanlisSayisi = 0, sonTekrarTarihi = NULL;");
};

export const setWordMasteryLevel = async (id: number, ustalikSeviyesi: number) => {
    const clamped = Math.max(0, Math.min(3, Math.round(ustalikSeviyesi)));
    const now = new Date().toISOString();
    await db.runAsync(
        "UPDATE words SET ustalikSeviyesi = ?, sonTekrarTarihi = ? WHERE id = ?",
        [clamped, now, id]
    );
    return clamped;
};

export const setWordsMasteryLevel = async (ids: number[], ustalikSeviyesi: number) => {
    if (ids.length === 0) return;
    const clamped = Math.max(0, Math.min(3, Math.round(ustalikSeviyesi)));
    const now = new Date().toISOString();
    const placeholders = ids.map(() => '?').join(',');
    await db.runAsync(
        `UPDATE words SET ustalikSeviyesi = ?, sonTekrarTarihi = ? WHERE id IN (${placeholders})`,
        [clamped, now, ...ids]
    );
};

export const insertTestSession = async (session: TestSessionType): Promise<number> => {
    const result = await db.runAsync(
        `INSERT INTO test_sessions (tarih, yon, toplamSoru, dogruSayisi, yanlisSayisi)
         VALUES (?, ?, ?, ?, ?)`,
        [session.tarih, session.yon, session.toplamSoru, session.dogruSayisi, session.yanlisSayisi]
    );
    return result.lastInsertRowId;
};

export const getTestSessions = async (): Promise<TestSessionType[]> => {
    try {
        const rows = await db.getAllAsync<TestSessionType>(
            "SELECT id, tarih, yon, toplamSoru, dogruSayisi, yanlisSayisi FROM test_sessions ORDER BY id DESC"
        );
        return rows;
    } catch (error) {
        console.error("Test geçmişi getirilirken hata:", error);
        return [];
    }
};

export const clearTestSessions = async (): Promise<void> => {
    await db.execAsync("DELETE FROM test_sessions;");
};

export const getLatestReaderDocument = async (): Promise<ReaderDocumentType | null> => {
    try {
        const row = await db.getFirstAsync<ReaderDocumentType>(
            "SELECT id, dosyaAdi, icerik, sonSayfa, guncellemeTarihi FROM reader_documents ORDER BY guncellemeTarihi DESC, id DESC LIMIT 1"
        );
        return row ?? null;
    } catch {
        return null;
    }
};

export const getRecentReaderDocuments = async (): Promise<ReaderDocumentType[]> => {
    try {
        return await db.getAllAsync<ReaderDocumentType>(
            "SELECT id, dosyaAdi, icerik, sonSayfa, guncellemeTarihi FROM reader_documents ORDER BY guncellemeTarihi DESC, id DESC LIMIT 20"
        );
    } catch {
        return [];
    }
};

export const deleteReaderDocument = async (docId: number): Promise<void> => {
    await db.runAsync("DELETE FROM reader_bookmarks WHERE documentId = ?", [docId]);
    await db.runAsync("DELETE FROM reader_documents WHERE id = ?", [docId]);
};

export const saveReaderDocument = async (
    dosyaAdi: string,
    icerik: string,
    sonSayfa = 1
): Promise<ReaderDocumentType> => {
    const now = new Date().toISOString();
    const existing = await db.getFirstAsync<ReaderDocumentType>(
        "SELECT id, dosyaAdi, icerik, sonSayfa, guncellemeTarihi FROM reader_documents WHERE dosyaAdi = ? ORDER BY id DESC LIMIT 1",
        [dosyaAdi]
    );
    if (existing?.id) {
        // Yeni yüklenen aynı isimli dosya ise içeriği güncelle; son sayfayı koru veya 1'e çek
        const nextPage = sonSayfa > 0 ? sonSayfa : existing.sonSayfa || 1;
        await db.runAsync(
            "UPDATE reader_documents SET icerik = ?, sonSayfa = ?, guncellemeTarihi = ? WHERE id = ?",
            [icerik, nextPage, now, existing.id]
        );
        return { id: existing.id, dosyaAdi, icerik, sonSayfa: nextPage, guncellemeTarihi: now };
    }
    const res = await db.runAsync(
        "INSERT INTO reader_documents (dosyaAdi, icerik, sonSayfa, guncellemeTarihi) VALUES (?, ?, ?, ?)",
        [dosyaAdi, icerik, sonSayfa, now]
    );
    return { id: res.lastInsertRowId, dosyaAdi, icerik, sonSayfa, guncellemeTarihi: now };
};

export const updateReaderLastPage = async (docId: number, sonSayfa: number): Promise<void> => {
    const now = new Date().toISOString();
    await db.runAsync(
        "UPDATE reader_documents SET sonSayfa = ?, guncellemeTarihi = ? WHERE id = ?",
        [sonSayfa, now, docId]
    );
};

export const getReaderBookmarks = async (documentId: number): Promise<ReaderBookmarkType[]> => {
    try {
        return await db.getAllAsync<ReaderBookmarkType>(
            "SELECT id, documentId, sayfaNo, notMetni, eklenmeTarihi FROM reader_bookmarks WHERE documentId = ? ORDER BY sayfaNo ASC",
            [documentId]
        );
    } catch {
        return [];
    }
};

export const toggleReaderBookmark = async (
    documentId: number,
    sayfaNo: number,
    notMetni?: string
): Promise<boolean> => {
    const existing = await db.getFirstAsync<{ id: number }>(
        "SELECT id FROM reader_bookmarks WHERE documentId = ? AND sayfaNo = ?",
        [documentId, sayfaNo]
    );
    if (existing?.id) {
        await db.runAsync("DELETE FROM reader_bookmarks WHERE id = ?", [existing.id]);
        return false;
    }
    await db.runAsync(
        "INSERT INTO reader_bookmarks (documentId, sayfaNo, notMetni, eklenmeTarihi) VALUES (?, ?, ?, ?)",
        [documentId, sayfaNo, notMetni ?? '', new Date().toISOString()]
    );
    return true;
};

export const getSetting = async (key: string): Promise<string | null> => {
    try {
        const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
        return row?.value ?? null;
    } catch {
        return null;
    }
};

export const setSetting = async (key: string, value: string): Promise<void> => {
    await db.runAsync(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value]
    );
};

/**
 * Excel'den veri yüklerken eski verileri silip yenilerini toplu ekleme
 * Bu işlem "Transaction" (İşlem bloğu) kullanılarak yapılmalı ki eğer biri hata verirse hiçbiri eklenmesin (veritabanı tutarlılığı).
 * @param words Excel'den gelen yeni kelimeler
 */
export const clearAndInsertWords = async (words: WordType[]) => {
    try {
        // Tabloyu tamamen temizleme (id numarasını da sıfırlamak için tabloyu silip baştan oluşturacağız veya DELETE kullanacağız)
        await db.execAsync("DELETE FROM words;");

        // Hızlı toplu ekleme (Bulk insert) için statement (ifade) hazırlıyoruz. 
        // Ancak expo-sqlite'ta runAsync içindeki döngü ile idare edilebilir. Daha performanslı olması için withTransaction kullanılır.
        // openDatabaseSync kullandığımız için withTransactionAsync veya düz for döngüsü kullanabiliriz.
        for (const word of words) {
            await insertWord(word);
        }
        console.log("Eski veriler silindi ve yeni Excel verileri eklendi.");
    } catch (error) {
        console.error("Toplu veri ekleme sırasında hata:", error);
        throw error;
    }
};

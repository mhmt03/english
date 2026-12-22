import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '@/contexts/ThemeContext';
import { useAppLanguage } from '@/contexts/LanguageContext';
import {
  deleteReaderDocument,
  deleteWord,
  getLatestReaderDocument,
  getReaderBookmarks,
  getRecentReaderDocuments,
  getSetting,
  getWords,
  insertWord,
  saveReaderDocument,
  setSetting,
  toggleReaderBookmark,
  updateReaderLastPage,
} from '@/database/db';
import { getReaderViewMode, translateReaderText } from '@/services/exampleService';
import { ReaderBookmarkType, ReaderDocumentType, ReaderPreferences, ReaderViewMode } from '@/types';
import { paginateText, pickAndParseDocument } from '@/utils/docxUtils';

const SETTING_READER_PREFS = 'reader_preferences';

const DEFAULT_PREFS: ReaderPreferences = {
  fontSize: 17,
  fontColor: '#0f172a',
  bgColor: '#ffffff',
  highlightWords: true,
  highlightColor: '#fef08a',
};

const BG_PRESETS = [
  { label: 'Beyaz', bg: '#ffffff', defaultText: '#0f172a' },
  { label: 'Sepya', bg: '#f8f1e4', defaultText: '#3b2f2f' },
  { label: 'Açık Gri', bg: '#f1f5f9', defaultText: '#0f172a' },
  { label: 'Pastel Yeşil', bg: '#ecfdf5', defaultText: '#14532d' },
  { label: 'Pastel Mavi', bg: '#eff6ff', defaultText: '#1e3a8a' },
  { label: 'Pastel Mor', bg: '#f5f3ff', defaultText: '#3b0764' },
  { label: 'Antrasit', bg: '#1e293b', defaultText: '#e2e8f0' },
  { label: 'Gece', bg: '#0f172a', defaultText: '#f8fafc' },
];

const FONT_COLOR_PRESETS = [
  { label: 'Siyah', color: '#0f172a' },
  { label: 'Antrasit', color: '#334155' },
  { label: 'Kahve', color: '#3b2f2f' },
  { label: 'Lacivert', color: '#1e3a8a' },
  { label: 'Yeşil', color: '#14532d' },
  { label: 'Bordo', color: '#7f1d1d' },
  { label: 'Açık Gri', color: '#e2e8f0' },
  { label: 'Beyaz', color: '#f8fafc' },
];

const HIGHLIGHT_PRESETS = [
  { bg: '#fef08a', text: '#78350f' },
  { bg: '#fed7aa', text: '#7c2d12' },
  { bg: '#bbf7d0', text: '#14532d' },
  { bg: '#bfdbfe', text: '#1e3a8a' },
  { bg: '#fbcfe8', text: '#831843' },
  { bg: '#ddd6fe', text: '#4c1d95' },
];

interface TokenItem {
  raw: string;
  clean: string;
  paraIdx: number;
  globalIdx: number;
}

function cleanTokenText(tok: string): string {
  return tok.replace(/^[^a-zA-Z0-9'-]+|[^a-zA-Z0-9'-]+$/g, '');
}

export default function OkuyucuScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useAppTheme();
  const { language } = useAppLanguage();
  const [doc, setDoc] = useState<ReaderDocumentType | null>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1); // 1-based
  const [bookmarks, setBookmarks] = useState<ReaderBookmarkType[]>([]);
  const [prefs, setPrefs] = useState<ReaderPreferences>(DEFAULT_PREFS);
  const [viewMode, setViewMode] = useState<ReaderViewMode>('paged');
  const [focusMode, setFocusMode] = useState(false);
  const [dictWordMap, setDictWordMap] = useState<Map<string, number>>(new Map());

  const [loadingFile, setLoadingFile] = useState(false);
  const [recentDocs, setRecentDocs] = useState<ReaderDocumentType[]>([]);
  const [recentModalVisible, setRecentModalVisible] = useState(false);
  const [appearanceVisible, setAppearanceVisible] = useState(false);
  const [bookmarksVisible, setBookmarksVisible] = useState(false);
  const [jumpModalVisible, setJumpModalVisible] = useState(false);
  const [jumpInput, setJumpInput] = useState('');

  // Selection & translation state
  const [selStart, setSelStart] = useState<number | null>(null);
  const [selEnd, setSelEnd] = useState<number | null>(null);
  const [translating, setTranslating] = useState(false);
  const [translationResult, setTranslationResult] = useState<{
    source: string;
    translation: string;
    usedMode: string;
    contextSentence: string;
  } | null>(null);

  // Add to dictionary modal
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [addEn, setAddEn] = useState('');
  const [addTr, setAddTr] = useState('');
  const [addExampleEn, setAddExampleEn] = useState('');
  const [addExampleTr, setAddExampleTr] = useState('');
  const [addSaving, setAddSaving] = useState(false);

  const loadDictionarySet = useCallback(async () => {
    const all = await getWords('sirayla', 'tumu');
    const map = new Map<string, number>();
    for (const w of all) {
      const k = w.ingilizceKelime.trim().toLowerCase();
      if (k && w.id) map.set(k, w.id);
    }
    setDictWordMap(map);
  }, []);

  const loadInitial = useCallback(async () => {
    const [latestDoc, allRecent, prefsRaw, rViewMode] = await Promise.all([
      getLatestReaderDocument(),
      getRecentReaderDocuments(),
      getSetting(SETTING_READER_PREFS),
      getReaderViewMode(),
      loadDictionarySet(),
    ]);
    setRecentDocs(allRecent);
    setViewMode(rViewMode);

    if (prefsRaw) {
      try {
        const parsed = JSON.parse(prefsRaw);
        setPrefs({ ...DEFAULT_PREFS, ...parsed });
      } catch {
        // ignore invalid json
      }
    }

    if (latestDoc) {
      const paged = paginateText(latestDoc.icerik);
      const safePage = Math.max(1, Math.min(paged.length, latestDoc.sonSayfa || 1));
      setDoc(latestDoc);
      setPages(paged);
      setCurrentPage(safePage);
      if (latestDoc.id) {
        const bms = await getReaderBookmarks(latestDoc.id);
        setBookmarks(bms);
      }
    }
  }, [loadDictionarySet]);

  useFocusEffect(
    useCallback(() => {
      loadInitial();
    }, [loadInitial])
  );

  useEffect(() => {
    navigation.setOptions({
      tabBarStyle: focusMode
        ? { display: 'none' }
        : { paddingBottom: 5, backgroundColor: colors.tabBg, borderTopColor: colors.tabBorder },
    });
  }, [focusMode, navigation, colors.tabBg, colors.tabBorder]);

  const updatePrefs = async (next: Partial<ReaderPreferences>) => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    await setSetting(SETTING_READER_PREFS, JSON.stringify(merged));
  };

  const handleOpenDocument = async () => {
    setLoadingFile(true);
    try {
      const parsed = await pickAndParseDocument();
      if (!parsed) return;
      const saved = await saveReaderDocument(parsed.fileName, parsed.text, 1);
      const paged = paginateText(saved.icerik);
      const safePage = Math.max(1, Math.min(paged.length, saved.sonSayfa || 1));
      setDoc(saved);
      setPages(paged);
      setCurrentPage(safePage);
      setSelStart(null);
      setSelEnd(null);
      setTranslationResult(null);
      if (saved.id) {
        const [bms, allRecent] = await Promise.all([
          getReaderBookmarks(saved.id),
          getRecentReaderDocuments(),
        ]);
        setBookmarks(bms);
        setRecentDocs(allRecent);
      }
    } catch (e: any) {
      Alert.alert('Dosya Açılamadı', e?.message || 'Word/metin dosyası okunamadı.');
    } finally {
      setLoadingFile(false);
    }
  };

  const handleOpenRecentDoc = async (targetDoc: ReaderDocumentType) => {
    const paged = paginateText(targetDoc.icerik);
    const safePage = Math.max(1, Math.min(paged.length, targetDoc.sonSayfa || 1));
    setDoc(targetDoc);
    setPages(paged);
    setCurrentPage(safePage);
    setSelStart(null);
    setSelEnd(null);
    setTranslationResult(null);
    setRecentModalVisible(false);
    if (targetDoc.id) {
      await updateReaderLastPage(targetDoc.id, safePage);
      const [bms, allRecent] = await Promise.all([
        getReaderBookmarks(targetDoc.id),
        getRecentReaderDocuments(),
      ]);
      setBookmarks(bms);
      setRecentDocs(allRecent);
    }
  };

  const handleDeleteRecentDoc = (targetDoc: ReaderDocumentType) => {
    if (!targetDoc.id) return;
    Alert.alert(
      'Belgeyi Sil',
      `"${targetDoc.dosyaAdi}" son açılanlardan silinsin mi?`,
      [
        { text: 'İptal', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: async () => {
            await deleteReaderDocument(targetDoc.id!);
            const allRecent = await getRecentReaderDocuments();
            setRecentDocs(allRecent);
            if (doc?.id === targetDoc.id) {
              if (allRecent.length > 0) {
                await handleOpenRecentDoc(allRecent[0]);
              } else {
                setDoc(null);
                setPages([]);
                setCurrentPage(1);
                setBookmarks([]);
                setSelStart(null);
                setSelEnd(null);
                setTranslationResult(null);
              }
            }
          },
        },
      ]
    );
  };

  const formatDocDate = (iso: string) => {
    try {
      return new Date(iso).toLocaleString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const goToPage = async (targetPage: number) => {
    if (pages.length === 0) return;
    const clamped = Math.max(1, Math.min(pages.length, targetPage));
    setCurrentPage(clamped);
    setSelStart(null);
    setSelEnd(null);
    setTranslationResult(null);
    if (doc?.id) {
      await updateReaderLastPage(doc.id, clamped);
    }
  };

  const currentPageText = pages[currentPage - 1] || '';
  const activeText = viewMode === 'scroll' ? (doc?.icerik || '') : currentPageText;

  // Tokenize active text into paragraphs and global token indices
  const { paragraphsTokens, flatTokens } = useMemo(() => {
    const paras = activeText.split(/\n{2,}/);
    const flat: TokenItem[] = [];
    const grouped: TokenItem[][] = [];
    let gIdx = 0;

    paras.forEach((para, pIdx) => {
      const wordsInPara = para.split(/\s+/).filter(Boolean);
      const pTokens: TokenItem[] = [];
      for (const raw of wordsInPara) {
        const item: TokenItem = {
          raw,
          clean: cleanTokenText(raw),
          paraIdx: pIdx,
          globalIdx: gIdx,
        };
        pTokens.push(item);
        flat.push(item);
        gIdx++;
      }
      if (pTokens.length > 0) grouped.push(pTokens);
    });

    return { paragraphsTokens: grouped, flatTokens: flat };
  }, [activeText]);

  const selectedText = useMemo(() => {
    if (selStart === null || selEnd === null || flatTokens.length === 0) return '';
    const start = Math.max(0, Math.min(selStart, selEnd));
    const end = Math.min(flatTokens.length - 1, Math.max(selStart, selEnd));
    const slice = flatTokens.slice(start, end + 1);
    if (slice.length === 1) {
      return slice[0].clean || slice[0].raw;
    }
    return slice.map((t) => t.raw).join(' ').trim();
  }, [selStart, selEnd, flatTokens]);

  const getContextSentence = useCallback((): string => {
    if (selStart === null || flatTokens.length === 0) return '';
    const targetPara = flatTokens[selStart]?.paraIdx ?? 0;
    const paraTokens = flatTokens.filter((t) => t.paraIdx === targetPara);
    const paraText = paraTokens.map((t) => t.raw).join(' ');
    const sentences = paraText.split(/(?<=[.!?])\s+/);
    const needle = selectedText.trim().toLowerCase();
    const found = sentences.find((s) => s.toLowerCase().includes(needle));
    return (found || paraText).trim();
  }, [selStart, flatTokens, selectedText]);

  const handleTapToken = (globalIdx: number) => {
    setTranslationResult(null);
    if (selStart === null || (selStart !== null && selEnd !== null && selStart !== selEnd)) {
      setSelStart(globalIdx);
      setSelEnd(globalIdx);
      return;
    }
    setSelStart(Math.min(selStart, globalIdx));
    setSelEnd(Math.max(selStart, globalIdx));
  };

  const handleSelectSentence = () => {
    if (selStart === null || flatTokens.length === 0) return;
    const targetPara = flatTokens[selStart].paraIdx;
    let start = selStart;
    while (start > 0 && flatTokens[start - 1].paraIdx === targetPara) {
      const prevRaw = flatTokens[start - 1].raw;
      if (/[.!?]["')\]]*$/.test(prevRaw)) break;
      start--;
    }
    let end = selEnd ?? selStart;
    while (end < flatTokens.length - 1 && flatTokens[end + 1].paraIdx === targetPara) {
      if (/[.!?]["')\]]*$/.test(flatTokens[end].raw)) break;
      end++;
    }
    setSelStart(start);
    setSelEnd(end);
    setTranslationResult(null);
  };

  const handleTranslateSelection = async () => {
    if (!selectedText) return;
    setTranslating(true);
    try {
      const contextSentence = getContextSentence();
      const res = await translateReaderText(selectedText, contextSentence);
      setTranslationResult({
        source: selectedText,
        translation: res.translation,
        usedMode: res.usedMode,
        contextSentence,
      });
    } catch (e: any) {
      Alert.alert('Çeviri Hatası', e?.message || 'Çeviri yapılamadı.');
    } finally {
      setTranslating(false);
    }
  };

  const handleOpenAddToDict = () => {
    if (!translationResult) return;
    setAddEn(translationResult.source);
    setAddTr(translationResult.translation);
    setAddExampleEn(translationResult.contextSentence);
    setAddExampleTr('');
    setAddModalVisible(true);
  };

  const handleSaveToDictionary = async () => {
    const en = addEn.trim();
    const tr = addTr.trim();
    if (!en || !tr) {
      Alert.alert('Eksik Bilgi', 'İngilizce kelime/ifade ve Türkçe karşılığı gereklidir.');
      return;
    }
    setAddSaving(true);
    try {
      await insertWord({
        ingilizceKelime: en,
        ingilizceOrnekCumle: addExampleEn.trim(),
        turkceKarsiligi: tr,
        ornekCumleTurkcesi: addExampleTr.trim(),
        eklenmeTarihi: new Date().toISOString(),
        listemdeMi: true,
        ustalikSeviyesi: 0,
        dogruSayisi: 0,
        yanlisSayisi: 0,
      });
      await loadDictionarySet();
      setAddModalVisible(false);
      Alert.alert('Sözlüğe Eklendi', `"${en}" sözlüğünüze eklendi ve metinde vurgulandı.`);
    } catch (e: any) {
      Alert.alert('Hata', e?.message || 'Sözlüğe eklenemedi.');
    } finally {
      setAddSaving(false);
    }
  };

  const selectedDictWordId = useMemo(() => {
    const key = selectedText.trim().toLowerCase();
    return key ? dictWordMap.get(key) : undefined;
  }, [selectedText, dictWordMap]);

  const handleRemoveFromDictionary = async () => {
    if (!selectedDictWordId) return;
    await deleteWord(selectedDictWordId);
    await loadDictionarySet();
    setSelStart(null);
    setSelEnd(null);
    setTranslationResult(null);
  };

  const isCurrentBookmarked = useMemo(
    () => bookmarks.some((b) => b.sayfaNo === currentPage),
    [bookmarks, currentPage]
  );

  const handleToggleBookmark = async () => {
    if (!doc?.id) return;
    const snippet = currentPageText.replace(/\s+/g, ' ').trim().slice(0, 70);
    await toggleReaderBookmark(doc.id, currentPage, snippet);
    const bms = await getReaderBookmarks(doc.id);
    setBookmarks(bms);
  };

  const handleJumpSubmit = () => {
    const num = parseInt(jumpInput.trim(), 10);
    if (Number.isNaN(num) || num < 1 || num > pages.length) {
      Alert.alert('Geçersiz Sayfa', `Lütfen 1 ile ${pages.length} arasında bir sayfa numarası girin.`);
      return;
    }
    setJumpModalVisible(false);
    setJumpInput('');
    goToPage(num);
  };

  const activeHighlight = useMemo(() => {
    const bg = prefs.highlightColor || '#fef08a';
    const preset = HIGHLIGHT_PRESETS.find((h) => h.bg === bg);
    return { bg, text: preset?.text || '#0f172a' };
  }, [prefs.highlightColor]);

  const renderParagraph = useCallback(
    (pTokens: TokenItem[], pIdx: number) => (
      <Text
        key={pIdx}
        style={[
          styles.paragraph,
          {
            fontSize: prefs.fontSize,
            lineHeight: Math.round(prefs.fontSize * 1.55),
            color: prefs.fontColor,
          },
        ]}
      >
        {pTokens.map((tok) => {
          const isSelected =
            selStart !== null &&
            selEnd !== null &&
            tok.globalIdx >= selStart &&
            tok.globalIdx <= selEnd;
          const isInDict =
            prefs.highlightWords &&
            tok.clean.length > 0 &&
            dictWordMap.has(tok.clean.toLowerCase());

          return (
            <Text
              key={tok.globalIdx}
              onPress={() => handleTapToken(tok.globalIdx)}
              style={[
                isInDict && {
                  backgroundColor: activeHighlight.bg,
                  color: activeHighlight.text,
                  fontWeight: '700',
                },
                isSelected && styles.selectedToken,
              ]}
            >
              {tok.raw + ' '}
            </Text>
          );
        })}
      </Text>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prefs.fontSize, prefs.fontColor, prefs.highlightWords, activeHighlight, selStart, selEnd, dictWordMap]
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      {/* Üst Araç Çubuğu */}
      {!focusMode && (
        <View style={[styles.topBar, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
          <View style={styles.topLeftGroup}>
            <TouchableOpacity style={styles.openBtn} onPress={handleOpenDocument} disabled={loadingFile}>
              {loadingFile ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Ionicons name="folder-open-outline" size={16} color="#fff" />
              )}
              <Text style={styles.openBtnText}>{doc ? 'Belge Değiştir' : 'Word / PDF Aç'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.toolBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
              onPress={async () => {
                const allRecent = await getRecentReaderDocuments();
                setRecentDocs(allRecent);
                setRecentModalVisible(true);
              }}
            >
              <Ionicons name="time-outline" size={17} color={colors.textSub} />
              {recentDocs.length > 0 && (
                <Text style={[styles.toolBadge, isDark && { color: '#60a5fa' }]}>{recentDocs.length}</Text>
              )}
            </TouchableOpacity>
          </View>

          {doc && (
            <View style={styles.topTools}>
              <TouchableOpacity
                style={[
                  styles.toolBtn,
                  { backgroundColor: colors.cardAlt, borderColor: colors.border },
                  prefs.highlightWords && (isDark ? { backgroundColor: '#451a03', borderColor: '#b45309' } : styles.toolBtnActive),
                ]}
                onPress={() => updatePrefs({ highlightWords: !prefs.highlightWords })}
              >
                <Ionicons
                  name="color-wand-outline"
                  size={17}
                  color={prefs.highlightWords ? (isDark ? '#fcd34d' : '#b45309') : colors.textMuted}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.toolBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                onPress={handleToggleBookmark}
              >
                <Ionicons
                  name={isCurrentBookmarked ? 'bookmark' : 'bookmark-outline'}
                  size={18}
                  color={isCurrentBookmarked ? '#d97706' : colors.textMuted}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.toolBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                onPress={() => setBookmarksVisible(true)}
              >
                <Ionicons name="bookmarks-outline" size={17} color={isDark ? '#60a5fa' : '#1d4ed8'} />
                {bookmarks.length > 0 && (
                  <Text style={[styles.toolBadge, isDark && { color: '#60a5fa' }]}>{bookmarks.length}</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.toolBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                onPress={() => setAppearanceVisible((v) => !v)}
              >
                <Ionicons name="text-outline" size={18} color={colors.textSub} />
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Görünüm Ayarları Paneli */}
      {!focusMode && appearanceVisible && doc && (
        <View style={[styles.appearancePanel, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
          <View style={styles.prefRow}>
            <Text style={[styles.prefLabel, { color: colors.textSub }]}>Yazı Boyutu ({prefs.fontSize})</Text>
            <View style={styles.fontSizeBtns}>
              <TouchableOpacity
                style={styles.sizeBtn}
                onPress={() => updatePrefs({ fontSize: Math.max(12, prefs.fontSize - 1) })}
              >
                <Text style={styles.sizeBtnText}>A-</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sizeBtn}
                onPress={() => updatePrefs({ fontSize: Math.min(30, prefs.fontSize + 1) })}
              >
                <Text style={styles.sizeBtnText}>A+</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.prefRow}>
            <Text style={styles.prefLabel}>Arka Fon</Text>
            <View style={styles.swatchRow}>
              {BG_PRESETS.map((b) => (
                <TouchableOpacity
                  key={b.bg}
                  style={[
                    styles.swatch,
                    { backgroundColor: b.bg },
                    prefs.bgColor === b.bg && styles.swatchActive,
                  ]}
                  onPress={() => updatePrefs({ bgColor: b.bg, fontColor: b.defaultText })}
                />
              ))}
            </View>
          </View>

          <View style={styles.prefRow}>
            <Text style={styles.prefLabel}>Yazı Rengi</Text>
            <View style={styles.swatchRow}>
              {FONT_COLOR_PRESETS.map((f) => (
                <TouchableOpacity
                  key={f.color}
                  style={[
                    styles.swatch,
                    { backgroundColor: f.color },
                    prefs.fontColor === f.color && styles.swatchActive,
                  ]}
                  onPress={() => updatePrefs({ fontColor: f.color })}
                />
              ))}
            </View>
          </View>

          <View style={styles.prefRow}>
            <Text style={styles.prefLabel}>Sözlükteki Kelimeleri Vurgula</Text>
            <Switch
              value={prefs.highlightWords}
              onValueChange={(v) => updatePrefs({ highlightWords: v })}
            />
          </View>

          {prefs.highlightWords && (
            <View style={styles.prefRow}>
              <Text style={styles.prefLabel}>Vurgu Rengi</Text>
              <View style={styles.swatchRow}>
                {HIGHLIGHT_PRESETS.map((h) => (
                  <TouchableOpacity
                    key={h.bg}
                    style={[
                      styles.swatch,
                      { backgroundColor: h.bg },
                      (prefs.highlightColor || '#fef08a') === h.bg && styles.swatchActive,
                    ]}
                    onPress={() => updatePrefs({ highlightColor: h.bg })}
                  />
                ))}
              </View>
            </View>
          )}
        </View>
      )}

      {/* Boş Ekran veya Okuma Alanı */}
      {!doc ? (
        <View style={styles.emptyBox}>
          <Ionicons name="book-outline" size={58} color={colors.textMuted} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>E-Kitap / Word Okuyucu</Text>
          <Text style={[styles.emptyDesc, { color: colors.textSub }]}>
            Cihazınızdan bir Word (.docx), PDF veya metin (.txt) dosyası yükleyin. Sayfalar arasında gezebilir, istediğiniz kelime/cümleyi işaretleyip çevirebilir ve sözlüğünüze ekleyebilirsiniz.
          </Text>
          <TouchableOpacity style={styles.bigOpenBtn} onPress={handleOpenDocument}>
            <Ionicons name="document-text-outline" size={20} color="#fff" />
            <Text style={styles.bigOpenBtnText}>Word (.docx), PDF veya Metin Seç</Text>
          </TouchableOpacity>
          {recentDocs.length > 0 && (
            <TouchableOpacity
              style={styles.recentOpenBtn}
              onPress={() => setRecentModalVisible(true)}
            >
              <Ionicons name="time-outline" size={18} color="#1d4ed8" />
              <Text style={styles.recentOpenBtnText}>
                Son Açılan Dosyalar ({recentDocs.length})
              </Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <>
          {!focusMode && (
            <View style={[styles.docBanner, { backgroundColor: isDark ? '#1e293b' : '#e2e8f0' }]}>
              <Text style={[styles.docTitle, { color: colors.text }]} numberOfLines={1}>
                {doc.dosyaAdi}
              </Text>
              <Text style={[styles.docHint, { color: colors.textMuted }]}>Kelime veya cümle seçmek için dokunun</Text>
            </View>
          )}

          {viewMode === 'scroll' ? (
            <FlatList
              data={paragraphsTokens}
              keyExtractor={(_, idx) => String(idx)}
              renderItem={({ item, index }) => renderParagraph(item, index)}
              style={[styles.readerScroll, { backgroundColor: prefs.bgColor }]}
              contentContainerStyle={styles.readerContent}
              initialNumToRender={14}
              windowSize={7}
            />
          ) : (
            <ScrollView
              style={[styles.readerScroll, { backgroundColor: prefs.bgColor }]}
              contentContainerStyle={styles.readerContent}
            >
              {paragraphsTokens.map((pTokens, pIdx) => renderParagraph(pTokens, pIdx))}
            </ScrollView>
          )}

          {/* Seçim & Çeviri Çubuğu */}
          {selStart !== null && (
            <View
              style={[
                styles.selectionBar,
                {
                  backgroundColor: colors.card,
                  borderTopColor: colors.border,
                  paddingBottom: focusMode ? Math.max(insets.bottom + 20, 36) : 12,
                },
              ]}
            >
              <View style={styles.selectionTop}>
                <Text style={[styles.selectionPreview, { color: colors.text }]} numberOfLines={2}>
                  “{selectedText}”
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setSelStart(null);
                    setSelEnd(null);
                    setTranslationResult(null);
                  }}
                >
                  <Ionicons name="close-circle" size={20} color="#64748b" />
                </TouchableOpacity>
              </View>

              <View style={styles.selectionActions}>
                <TouchableOpacity style={styles.selBtnSecondary} onPress={handleSelectSentence}>
                  <Text style={styles.selBtnSecondaryText}>Cümleyi Seç</Text>
                </TouchableOpacity>
                {selectedDictWordId && (
                  <TouchableOpacity
                    style={styles.selBtnDanger}
                    onPress={handleRemoveFromDictionary}
                  >
                    <Ionicons name="trash-outline" size={14} color="#dc2626" />
                    <Text style={styles.selBtnDangerText}>Sözlükten Kaldır</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.selBtnPrimary}
                  onPress={handleTranslateSelection}
                  disabled={translating}
                >
                  {translating ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Ionicons name="language-outline" size={16} color="#fff" />
                  )}
                  <Text style={styles.selBtnPrimaryText}>
                    {translating ? 'Çevriliyor...' : 'Çevir'}
                  </Text>
                </TouchableOpacity>
              </View>

              {translationResult && (
                <View style={styles.translationBox}>
                  <View style={styles.translationHeader}>
                    <Text style={styles.translationMode}>{translationResult.usedMode}</Text>
                    <TouchableOpacity style={styles.addDictBtn} onPress={handleOpenAddToDict}>
                      <Ionicons name="add-circle" size={15} color="#fff" />
                      <Text style={styles.addDictBtnText}>Sözlüğe Ekle</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.translationText}>{translationResult.translation}</Text>
                </View>
              )}
            </View>
          )}

          {/* Alt Sayfalama Çubuğu (Metnin üzerinde yüzen saydam bar) */}
          {viewMode === 'paged' && selStart === null && (
            <View
              style={[
                styles.pagerBar,
                {
                  bottom: focusMode ? Math.max(insets.bottom + 24, 42) : 8,
                },
              ]}
            >
              <TouchableOpacity
                style={[
                  styles.pagerBtn,
                  currentPage <= 1 && styles.pagerBtnDisabled,
                ]}
                disabled={currentPage <= 1}
                onPress={() => goToPage(currentPage - 1)}
              >
                <Ionicons name="chevron-back" size={18} color="rgba(15, 23, 42, 0.72)" />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.pageIndicatorBtn}
                onPress={() => {
                  setJumpInput(String(currentPage));
                  setJumpModalVisible(true);
                }}
              >
                <Text style={styles.pageIndicatorText}>
                  {currentPage} / {pages.length}
                </Text>
                <Ionicons name="swap-vertical-outline" size={14} color="#2563eb" />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.pagerBtn,
                  currentPage >= pages.length && styles.pagerBtnDisabled,
                ]}
                disabled={currentPage >= pages.length}
                onPress={() => goToPage(currentPage + 1)}
              >
                <Ionicons name="chevron-forward" size={18} color="rgba(15, 23, 42, 0.72)" />
              </TouchableOpacity>
            </View>
          )}

          {/* Yüzen Tam Ekran / Odak Modu Butonu */}
          {selStart === null && (
            <TouchableOpacity
              style={[
                styles.floatingFocusBtn,
                focusMode && styles.focusToggleBtnActive,
                {
                  bottom:
                    viewMode === 'paged'
                      ? (focusMode ? Math.max(insets.bottom + 82, 100) : 64)
                      : focusMode
                        ? Math.max(insets.bottom + 28, 46)
                        : 18,
                },
              ]}
              onPress={() => setFocusMode((v) => !v)}
            >
              <Ionicons
                name={focusMode ? 'contract-outline' : 'expand-outline'}
                size={20}
                color={focusMode ? '#fff' : '#0f172a'}
              />
            </TouchableOpacity>
          )}
        </>
      )}

      {/* Sayfaya Git Modalı */}
      <Modal
        visible={jumpModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setJumpModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.smallModalCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Sayfaya Atla (1 - {pages.length})</Text>
            <TextInput
              style={[styles.modalInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
              keyboardType="number-pad"
              value={jumpInput}
              onChangeText={setJumpInput}
              placeholder="Sayfa numarası..."
              placeholderTextColor={colors.textMuted}
              autoFocus
            />
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={[styles.modalCancelBtn, { backgroundColor: colors.cardAlt }]}
                onPress={() => setJumpModalVisible(false)}
              >
                <Text style={[styles.modalCancelText, { color: colors.textSub }]}>İptal</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalOkBtn} onPress={handleJumpSubmit}>
                <Text style={styles.modalOkText}>Git</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Kitap Ayraçları Modalı */}
      <Modal
        visible={bookmarksVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setBookmarksVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.listModalCard, { backgroundColor: colors.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>Kitap Ayraçları</Text>
              <TouchableOpacity onPress={() => setBookmarksVisible(false)}>
                <Ionicons name="close" size={22} color={colors.textSub} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={{ gap: 8 }}>
              {bookmarks.length === 0 ? (
                <Text style={[styles.emptyBookmarkText, { color: colors.textMuted }]}>
                  Henüz eklenmiş kitap ayracı yok. Sağ üstteki ayraç simgesine dokunarak bulunduğunuz sayfayı kaydedebilirsiniz.
                </Text>
              ) : (
                bookmarks.map((bm) => (
                  <TouchableOpacity
                    key={bm.id ?? bm.sayfaNo}
                    style={[
                      styles.bookmarkItem,
                      { backgroundColor: colors.cardAlt, borderColor: colors.border },
                      bm.sayfaNo === currentPage && (isDark ? { backgroundColor: '#1e3a8a', borderColor: '#3b82f6' } : styles.bookmarkItemActive),
                    ]}
                    onPress={() => {
                      setBookmarksVisible(false);
                      goToPage(bm.sayfaNo);
                    }}
                  >
                    <View style={styles.bookmarkPageBadge}>
                      <Ionicons name="bookmark" size={14} color="#d97706" />
                      <Text style={[styles.bookmarkPageText, { color: colors.text }]}>Sayfa {bm.sayfaNo}</Text>
                    </View>
                    {!!bm.notMetni && (
                      <Text style={[styles.bookmarkSnippet, { color: colors.textSub }]} numberOfLines={2}>
                        {bm.notMetni}...
                      </Text>
                    )}
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Sözlüğe Ekle Modalı */}
      <Modal
        visible={addModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAddModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.listModalCard, { backgroundColor: colors.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>Sözlüğe Ekle</Text>
              <TouchableOpacity onPress={() => setAddModalVisible(false)}>
                <Ionicons name="close" size={22} color={colors.textSub} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              <Text style={[styles.inputLabel, { color: colors.textSub }]}>{language.name} Kelime / Cümle *</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
                value={addEn}
                onChangeText={setAddEn}
              />

              <Text style={[styles.inputLabel, { color: colors.textSub }]}>Türkçe Karşılığı *</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
                value={addTr}
                onChangeText={setAddTr}
              />

              <Text style={[styles.inputLabel, { color: colors.textSub }]}>{language.name} Örnek Cümle</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
                value={addExampleEn}
                onChangeText={setAddExampleEn}
                multiline
              />

              <Text style={[styles.inputLabel, { color: colors.textSub }]}>Örnek Cümle Türkçesi (İsteğe bağlı)</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
                value={addExampleTr}
                onChangeText={setAddExampleTr}
                multiline
              />

              <TouchableOpacity
                style={styles.modalOkBtn}
                onPress={handleSaveToDictionary}
                disabled={addSaving}
              >
                <Text style={styles.modalOkText}>
                  {addSaving ? 'Ekleniyor...' : 'Sözlüğe Kaydet'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Son Açılan Dosyalar Modalı */}
      <Modal
        visible={recentModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setRecentModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.listModalCard, { backgroundColor: colors.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>Son Açılan Dosyalar</Text>
              <TouchableOpacity onPress={() => setRecentModalVisible(false)}>
                <Ionicons name="close" size={22} color={colors.textSub} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>
              {recentDocs.length === 0 ? (
                <Text style={[styles.emptyBookmarkText, { color: colors.textMuted }]}>
                  Henüz açılmış bir dosya yok. Word, PDF veya metin dosyası açtığınızda burada listelenir.
                </Text>
              ) : (
                recentDocs.map((item) => {
                  const isCurrent = doc?.id === item.id;
                  return (
                    <View
                      key={item.id ?? item.dosyaAdi}
                      style={[
                        styles.recentItemRow,
                        { backgroundColor: colors.cardAlt, borderColor: colors.border },
                        isCurrent && (isDark ? { backgroundColor: '#1e3a8a', borderColor: '#3b82f6' } : styles.recentItemRowActive),
                      ]}
                    >
                      <TouchableOpacity
                        style={styles.recentItemMain}
                        onPress={() => handleOpenRecentDoc(item)}
                      >
                        <View style={styles.recentTitleRow}>
                          <Ionicons
                            name="document-text-outline"
                            size={16}
                            color={isCurrent ? '#1d4ed8' : '#475569'}
                          />
                          <Text
                            style={[
                              styles.recentItemTitle,
                              { color: colors.text },
                              isCurrent && (isDark ? { color: '#93c5fd' } : styles.recentItemTitleActive),
                            ]}
                            numberOfLines={1}
                          >
                            {item.dosyaAdi}
                          </Text>
                        </View>
                        <Text style={[styles.recentItemMeta, { color: colors.textMuted }]}>
                          Sayfa {item.sonSayfa || 1} • {formatDocDate(item.guncellemeTarihi)}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.recentDeleteBtn}
                        onPress={() => handleDeleteRecentDoc(item)}
                      >
                        <Ionicons name="trash-outline" size={17} color="#dc2626" />
                      </TouchableOpacity>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f1f5f9' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    gap: 8,
  },
  openBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#2563eb',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  openBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  topLeftGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  topTools: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  toolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  toolBtnActive: { backgroundColor: '#fef3c7', borderColor: '#fcd34d' },
  toolBadge: { fontSize: 11, fontWeight: '800', color: '#1d4ed8' },
  appearancePanel: {
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    gap: 10,
  },
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  prefLabel: { fontSize: 13, fontWeight: '700', color: '#334155' },
  fontSizeBtns: { flexDirection: 'row', gap: 8 },
  sizeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
  },
  sizeBtnText: { fontSize: 13, fontWeight: '800', color: '#1d4ed8' },
  swatchRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, justifyContent: 'flex-end', flex: 1, marginLeft: 10 },
  swatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
  },
  swatchActive: { borderColor: '#2563eb', borderWidth: 2.5 },
  emptyBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 28,
    gap: 12,
  },
  emptyTitle: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  emptyDesc: { fontSize: 14, color: '#475569', textAlign: 'center', lineHeight: 20 },
  bigOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#2563eb',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 6,
  },
  bigOpenBtnText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  docBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: '#e2e8f0',
    gap: 10,
  },
  docTitle: { flex: 1, fontSize: 12, fontWeight: '700', color: '#1e293b' },
  docHint: { fontSize: 11, color: '#475569', fontWeight: '600' },
  readerScroll: { flex: 1 },
  readerContent: { padding: 18, paddingBottom: 88, maxWidth: 720, width: '100%', alignSelf: 'center' },
  paragraph: { marginBottom: 14 },
  dictHighlightLight: {
    backgroundColor: '#fef08a',
    color: '#78350f',
    fontWeight: '700',
  },
  dictHighlightDark: {
    backgroundColor: '#854d0e',
    color: '#fef9c3',
    fontWeight: '700',
  },
  selectedToken: {
    backgroundColor: '#2563eb',
    color: '#ffffff',
  },
  selectionBar: {
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#cbd5e1',
    padding: 12,
    gap: 8,
  },
  selectionTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  selectionPreview: { flex: 1, fontSize: 13, fontWeight: '700', color: '#0f172a' },
  selectionActions: { flexDirection: 'row', gap: 8 },
  selBtnSecondary: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  selBtnSecondaryText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  selBtnDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  selBtnDangerText: { fontSize: 12, fontWeight: '700', color: '#dc2626' },
  selBtnPrimary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: '#2563eb',
  },
  selBtnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  translationBox: {
    backgroundColor: '#eff6ff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    padding: 10,
    gap: 6,
  },
  translationHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  translationMode: { fontSize: 11, fontWeight: '700', color: '#1d4ed8' },
  addDictBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#16a34a',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  addDictBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  translationText: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  pagerBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: 'transparent',
  },
  pagerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(226, 232, 240, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.45)',
  },
  pagerBtnDisabled: { opacity: 0.25 },
  pageIndicatorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 246, 255, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(147, 197, 253, 0.9)',
  },
  pageIndicatorText: { fontSize: 13, fontWeight: '800', color: '#1d4ed8' },
  floatingFocusBtn: {
    position: 'absolute',
    right: 16,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.82)',
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 6,
    elevation: 4,
  },
  focusToggleBtnActive: {
    backgroundColor: 'rgba(37, 99, 235, 0.88)',
    borderColor: '#2563eb',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: 18,
  },
  smallModalCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 18,
    gap: 12,
    maxWidth: 380,
    width: '100%',
    alignSelf: 'center',
  },
  listModalCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 18,
    gap: 12,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#334155' },
  modalInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
  },
  modalBtnRow: { flexDirection: 'row', gap: 10 },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
  },
  modalCancelText: { fontWeight: '700', color: '#475569' },
  modalOkBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: '#2563eb',
    alignItems: 'center',
  },
  modalOkText: { fontWeight: '700', color: '#fff', fontSize: 14 },
  emptyBookmarkText: { fontSize: 13, color: '#64748b', lineHeight: 19 },
  bookmarkItem: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  bookmarkItemActive: { backgroundColor: '#eff6ff', borderColor: '#93c5fd' },
  bookmarkPageBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  bookmarkPageText: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  bookmarkSnippet: { fontSize: 12, color: '#475569' },
  recentOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  recentOpenBtnText: { color: '#1d4ed8', fontWeight: '700', fontSize: 13 },
  recentItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 8,
  },
  recentItemRowActive: { backgroundColor: '#eff6ff', borderColor: '#93c5fd' },
  recentItemMain: { flex: 1, gap: 3 },
  recentTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  recentItemTitle: { flex: 1, fontSize: 13, fontWeight: '700', color: '#0f172a' },
  recentItemTitleActive: { color: '#1d4ed8' },
  recentItemMeta: { fontSize: 11, color: '#64748b' },
  recentDeleteBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#fef2f2',
  },
});

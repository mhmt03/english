import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  getWords,
  insertTestSession,
  insertWord,
  recordWordReview,
  toggleListemdeMi,
  updateWordExamples,
} from '@/database/db';
import { fetchOnlineExamples, lookupPopupDictionary } from '@/services/exampleService';
import { OnlineExampleResult, WordType } from '@/types';
import { useAppTheme } from '@/contexts/ThemeContext';
import { useAppLanguage } from '@/contexts/LanguageContext';

interface Props {
  direction: 'en-tr' | 'tr-en';
}

type FilterMode = 'tumu' | 'listemdekiler' | 'ogrenilmemis' | 'ogrenilen';
type OrderMode = 'sirayla' | 'oncelik' | 'alfabetik' | 'karisik';

const MASTERY_LABELS = [
  { label: 'Yeni', bg: '#e2e8f0', color: '#475569' },
  { label: 'Öğreniliyor', bg: '#fef3c7', color: '#b45309' },
  { label: 'Tekrar', bg: '#dbeafe', color: '#1d4ed8' },
  { label: 'Öğrenildi', bg: '#dcfce7', color: '#15803d' },
];

function speakWord(text: string, speechLang = 'en-US') {
  if (!text) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = speechLang;
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  } else {
    Alert.alert('Telaffuz', `"${text}" — Sesli telaffuz şu an web tarayıcısında destekleniyor.`);
  }
}

function triggerHaptic(type: 'light' | 'success' | 'error') {
  if (Platform.OS === 'web') return;
  try {
    if (type === 'light') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else if (type === 'success') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
  } catch {}
}

function normalizeForCompare(s: string): string {
  return s
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/[.,!?;:'"()\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTypingAnswerMatch(input: string, expected: string): boolean {
  const normInput = normalizeForCompare(input);
  if (!normInput) return false;
  const normFull = normalizeForCompare(expected);
  if (normInput === normFull) return true;
  // Virgül, noktalı virgül veya eğik çizgi ile ayrılmış eşanlamlılardan herhangi biri eşleşirse doğru say
  const candidates = expected
    .split(/[,;/|]/)
    .map((part) => normalizeForCompare(part))
    .filter(Boolean);
  return candidates.includes(normInput);
}

function buildHintMask(target: string, revealCount: number): string {
  const clean = target.split(/[,;/|]/)[0].trim();
  if (!clean) return '';
  let shown = 0;
  return clean
    .split('')
    .map((ch) => {
      if (ch === ' ') return '  ';
      if (shown < revealCount) {
        shown += 1;
        return ch;
      }
      return '_';
    })
    .join(' ');
}

export default function WordStudyView({ direction }: Props) {
  const router = useRouter();
  const { colors, isDark } = useAppTheme();
  const { language } = useAppLanguage();
  const [order, setOrder] = useState<OrderMode>('oncelik');
  const [filterMode, setFilterMode] = useState<FilterMode>('tumu');
  const [studyMode, setStudyMode] = useState<'card' | 'write' | 'quiz'>('card');
  const [showExampleFirst, setShowExampleFirst] = useState(false);

  const [words, setWords] = useState<WordType[]>([]);
  const [allWordsForQuiz, setAllWordsForQuiz] = useState<WordType[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isRevealed, setIsRevealed] = useState(false);

  // Oturum seri sayacı
  const [sessionKnown, setSessionKnown] = useState(0);
  const [sessionStreak, setSessionStreak] = useState(0);

  // Yazarak çalışma (Active Recall) state
  const [typedAnswer, setTypedAnswer] = useState('');
  const [writeChecked, setWriteChecked] = useState<'correct' | 'wrong' | null>(null);
  const [hintLevel, setHintLevel] = useState(0);
  const writeInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  // Quiz state
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [quizStarted, setQuizStarted] = useState(false);
  const [quizFinished, setQuizFinished] = useState(false);
  const [quizCorrect, setQuizCorrect] = useState(0);
  const [quizWrong, setQuizWrong] = useState(0);
  const [quizSeed, setQuizSeed] = useState(0);

  // Online example modal state
  const [onlineModalVisible, setOnlineModalVisible] = useState(false);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [onlineResult, setOnlineResult] = useState<OnlineExampleResult | null>(null);

  // Add word from online example state
  const [pickExample, setPickExample] = useState<{ english: string; turkish: string } | null>(null);
  const [pickStartIdx, setPickStartIdx] = useState<number | null>(null);
  const [pickEndIdx, setPickEndIdx] = useState<number | null>(null);
  const [pickEnWord, setPickEnWord] = useState('');
  const [pickTrWord, setPickTrWord] = useState('');
  const [pickAddToList, setPickAddToList] = useState(true);
  const [pickSaving, setPickSaving] = useState(false);

  // Popup Dictionary state
  const [dictModalVisible, setDictModalVisible] = useState(false);
  const [dictQuery, setDictQuery] = useState('');
  const [dictDirection, setDictDirection] = useState<'target-to-tr' | 'tr-to-target'>(
    direction === 'en-tr' ? 'target-to-tr' : 'tr-to-target'
  );
  const [dictLoading, setDictLoading] = useState(false);
  const [dictError, setDictError] = useState<string | null>(null);
  const [dictResult, setDictResult] = useState<{
    query: string;
    translation: string;
    usedMode: string;
    direction: 'target-to-tr' | 'tr-to-target';
  } | null>(null);
  const [dictAdding, setDictAdding] = useState(false);

  const fetchWords = useCallback(async () => {
    const [filtered, all] = await Promise.all([
      getWords(order, filterMode),
      getWords('sirayla', 'tumu'),
    ]);
    setWords(filtered);
    setAllWordsForQuiz(all);
    setCurrentIndex(0);
    setIsRevealed(false);
    setSelectedChoice(null);
    setQuizStarted(false);
    setQuizFinished(false);
    setQuizCorrect(0);
    setQuizWrong(0);
  }, [order, filterMode]);

  useFocusEffect(
    useCallback(() => {
      fetchWords();
    }, [fetchWords])
  );

  const currentWord = words[currentIndex] || null;
  const masteredCount = useMemo(
    () => words.filter((w) => (w.ustalikSeviyesi ?? 0) >= 3).length,
    [words]
  );

  const currentWordId = currentWord?.id;

  const quizOptions = useMemo(() => {
    if (!quizStarted || studyMode !== 'quiz' || words.length === 0) return [];
    const targetWord = words[currentIndex];
    if (!targetWord) return [];

    const correctValue = (
      direction === 'en-tr' ? targetWord.turkceKarsiligi : targetWord.ingilizceKelime
    ).trim();
    const pool = allWordsForQuiz
      .filter((w) => w.id !== targetWord.id)
      .map((w) => (direction === 'en-tr' ? w.turkceKarsiligi : w.ingilizceKelime).trim())
      .filter((v) => v && v !== correctValue);

    const uniqueDistractors: string[] = [];
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    for (const item of shuffled) {
      if (!uniqueDistractors.includes(item)) uniqueDistractors.push(item);
      if (uniqueDistractors.length === 3) break;
    }

    return [correctValue, ...uniqueDistractors].sort(() => Math.random() - 0.5);
    // Sadece soru ID'si, yön, mod veya test oturumu değiştiğinde şıkları üret;
    // cevap verilince `words` güncellendiğinde şıkların yeri değişmesin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWordId, currentIndex, allWordsForQuiz, direction, studyMode, quizStarted, quizSeed]);

  const goToIndex = useCallback(
    (idx: number) => {
      if (words.length === 0) return;
      const wrapped = (idx + words.length) % words.length;
      setCurrentIndex(wrapped);
      setIsRevealed(false);
      setSelectedChoice(null);
      setTypedAnswer('');
      setWriteChecked(null);
      setHintLevel(0);
    },
    [words.length]
  );

  const handleStartQuiz = () => {
    setQuizCorrect(0);
    setQuizWrong(0);
    setCurrentIndex(0);
    setIsRevealed(false);
    setSelectedChoice(null);
    setQuizFinished(false);
    setQuizStarted(true);
    setQuizSeed((s) => s + 1);
  };

  const handleFinishQuiz = async (correctTotal: number, wrongTotal: number) => {
    const answered = correctTotal + wrongTotal;
    if (answered > 0) {
      await insertTestSession({
        tarih: new Date().toISOString(),
        yon: direction,
        toplamSoru: answered,
        dogruSayisi: correctTotal,
        yanlisSayisi: wrongTotal,
      });
    }
    setQuizFinished(true);
  };

  const handleReview = useCallback(
    async (known: boolean) => {
      if (!currentWord?.id) return;
      triggerHaptic(known ? 'success' : 'error');
      if (known) {
        setSessionKnown((k) => k + 1);
        setSessionStreak((s) => s + 1);
      } else {
        setSessionStreak(0);
      }
      const updatedStats = await recordWordReview(currentWord.id, known, true);
      const shouldKeepInFilter =
        (filterMode === 'tumu') ||
        (filterMode === 'listemdekiler' && updatedStats.listemdeMi) ||
        (filterMode === 'ogrenilmemis' && updatedStats.ustalikSeviyesi < 3) ||
        (filterMode === 'ogrenilen' && updatedStats.ustalikSeviyesi >= 3);

      if (!shouldKeepInFilter) {
        const nextWords = words.filter((_, i) => i !== currentIndex);
        setWords(nextWords);
        setIsRevealed(false);
        setSelectedChoice(null);
        setTypedAnswer('');
        setWriteChecked(null);
        setHintLevel(0);
        if (nextWords.length === 0) {
          setCurrentIndex(0);
        } else {
          setCurrentIndex(currentIndex >= nextWords.length ? 0 : currentIndex);
        }
      } else {
        setWords((prev) =>
          prev.map((w, i) => (i === currentIndex ? { ...w, ...updatedStats } : w))
        );
        goToIndex(currentIndex + 1);
      }
    },
    [currentWord?.id, currentIndex, filterMode, words, goToIndex]
  );

  const handleCheckWrittenAnswer = async () => {
    if (!currentWord?.id) return;
    if (writeChecked !== null) {
      goToIndex(currentIndex + 1);
      setTimeout(() => writeInputRef.current?.focus(), 60);
      return;
    }
    const expected = (
      direction === 'en-tr' ? currentWord.turkceKarsiligi : currentWord.ingilizceKelime
    ).trim();
    const ok = isTypingAnswerMatch(typedAnswer, expected);
    setWriteChecked(ok ? 'correct' : 'wrong');
    triggerHaptic(ok ? 'success' : 'error');
    if (ok) {
      setSessionKnown((k) => k + 1);
      setSessionStreak((s) => s + 1);
    } else {
      setSessionStreak(0);
    }
    const updatedStats = await recordWordReview(currentWord.id, ok);
    setWords((prev) =>
      prev.map((w, i) => (i === currentIndex ? { ...w, ...updatedStats } : w))
    );
  };

  const handleQuizSelect = useCallback(
    async (choice: string) => {
      if (!currentWord?.id || selectedChoice !== null) return;
      setSelectedChoice(choice);
      const correctValue = (
        direction === 'en-tr' ? currentWord.turkceKarsiligi : currentWord.ingilizceKelime
      ).trim();
      const isCorrect = choice.trim() === correctValue;
      triggerHaptic(isCorrect ? 'success' : 'error');
      if (isCorrect) {
        setQuizCorrect((c) => c + 1);
        setSessionKnown((k) => k + 1);
        setSessionStreak((s) => s + 1);
      } else {
        setQuizWrong((w) => w + 1);
        setSessionStreak(0);
      }
      const updatedStats = await recordWordReview(currentWord.id, isCorrect);
      setWords((prev) =>
        prev.map((w, i) => (i === currentIndex ? { ...w, ...updatedStats } : w))
      );
    },
    [currentWord, selectedChoice, direction, currentIndex]
  );

  // PC / Web klavye kısayolları (Boşluk: çevir/ilerle, ←/→: gez, 1-4: seçenek/değerlendirme)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (onlineModalVisible) {
        if (e.key === 'Escape') setOnlineModalVisible(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (studyMode === 'card' && currentWord) {
        if (e.code === 'Space') {
          e.preventDefault();
          setIsRevealed((v) => !v);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          goToIndex(currentIndex + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goToIndex(currentIndex - 1);
        } else if (e.key === '1') {
          handleReview(false);
        } else if (e.key === '2') {
          handleReview(true);
        }
      } else if (studyMode === 'quiz' && quizStarted && !quizFinished) {
        if (['1', '2', '3', '4'].includes(e.key) && selectedChoice === null) {
          const idx = Number(e.key) - 1;
          if (quizOptions[idx]) {
            e.preventDefault();
            handleQuizSelect(quizOptions[idx]);
          }
        } else if ((e.key === 'Enter' || e.code === 'Space') && selectedChoice !== null) {
          e.preventDefault();
          if (currentIndex + 1 >= words.length) {
            handleFinishQuiz(quizCorrect, quizWrong);
          } else {
            goToIndex(currentIndex + 1);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    onlineModalVisible,
    studyMode,
    currentWord,
    currentIndex,
    words.length,
    quizStarted,
    quizFinished,
    selectedChoice,
    quizOptions,
    quizCorrect,
    quizWrong,
    goToIndex,
    handleReview,
    handleQuizSelect,
  ]);

  const handleToggleList = async () => {
    if (!currentWord?.id) return;
    const nextVal = !currentWord.listemdeMi;
    await toggleListemdeMi(currentWord.id, nextVal);
    setWords((prev) =>
      prev.map((w, i) => (i === currentIndex ? { ...w, listemdeMi: nextVal } : w))
    );
  };

  const handleLookupDictionary = async () => {
    const q = dictQuery.trim();
    if (!q) return;
    setDictLoading(true);
    setDictError(null);
    try {
      const res = await lookupPopupDictionary(q, dictDirection);
      setDictResult({
        query: q,
        translation: res.translation,
        usedMode: res.usedMode,
        direction: dictDirection,
      });
    } catch (err: any) {
      setDictError(err?.message || 'Çeviri yapılamadı.');
    } finally {
      setDictLoading(false);
    }
  };

  const handleAddDictWordToList = async () => {
    if (!dictResult) return;
    setDictAdding(true);
    try {
      const targetWord =
        dictResult.direction === 'target-to-tr' ? dictResult.query : dictResult.translation;
      const turkishMeaning =
        dictResult.direction === 'target-to-tr' ? dictResult.translation : dictResult.query;
      await insertWord({
        ingilizceKelime: targetWord,
        ingilizceOrnekCumle: '',
        turkceKarsiligi: turkishMeaning,
        ornekCumleTurkcesi: '',
        eklenmeTarihi: new Date().toISOString(),
        listemdeMi: true,
        ustalikSeviyesi: 0,
        dogruSayisi: 0,
        yanlisSayisi: 0,
      });
      await fetchWords();
      Alert.alert('Eklendi', `"${targetWord}" kelimeler listenize eklendi.`);
    } catch (e: any) {
      Alert.alert('Hata', e?.message || 'Kelime eklenemedi.');
    } finally {
      setDictAdding(false);
    }
  };

  const handleOpenOnlineExamples = async () => {
    if (!currentWord) return;
    setOnlineModalVisible(true);
    setOnlineLoading(true);
    setOnlineError(null);
    setOnlineResult(null);
    setPickExample(null);
    try {
      const res = await fetchOnlineExamples(
        currentWord.ingilizceKelime,
        currentWord.turkceKarsiligi
      );
      setOnlineResult(res);
    } catch (err: any) {
      setOnlineError(err?.message || 'Online örnek cümleler alınamadı.');
    } finally {
      setOnlineLoading(false);
    }
  };

  const cleanToken = (tok: string) => tok.replace(/^[^a-zA-Z0-9'-]+|[^a-zA-Z0-9'-]+$/g, '');

  const handleOpenPickFromExample = (english: string, turkish: string) => {
    setPickExample({ english, turkish });
    setPickStartIdx(null);
    setPickEndIdx(null);
    setPickEnWord('');
    setPickTrWord('');
    setPickAddToList(true);
  };

  const handleTapExampleToken = (idx: number, tokens: string[]) => {
    if (pickStartIdx === null || (pickStartIdx !== null && pickEndIdx !== null && pickStartIdx !== pickEndIdx)) {
      setPickStartIdx(idx);
      setPickEndIdx(idx);
      setPickEnWord(cleanToken(tokens[idx]));
      return;
    }
    const start = Math.min(pickStartIdx, idx);
    const end = Math.max(pickStartIdx, idx);
    setPickStartIdx(start);
    setPickEndIdx(end);
    const phrase = tokens
      .slice(start, end + 1)
      .map((t, i) => (i === 0 ? t.replace(/^[^a-zA-Z0-9'-]+/, '') : i === end - start ? t.replace(/[^a-zA-Z0-9'-]+$/, '') : t))
      .join(' ');
    setPickEnWord(phrase.trim());
  };

  const handleAddPickedWord = async () => {
    if (!pickExample) return;
    const en = pickEnWord.trim();
    const tr = pickTrWord.trim();
    if (!en || !tr) {
      Alert.alert('Eksik Bilgi', 'Lütfen İngilizce kelime/ifadeyi ve Türkçe karşılığını girin.');
      return;
    }
    setPickSaving(true);
    try {
      await insertWord({
        ingilizceKelime: en,
        ingilizceOrnekCumle: pickExample.english,
        turkceKarsiligi: tr,
        ornekCumleTurkcesi: pickExample.turkish,
        eklenmeTarihi: new Date().toISOString(),
        listemdeMi: pickAddToList,
        ustalikSeviyesi: 0,
        dogruSayisi: 0,
        yanlisSayisi: 0,
      });
      const all = await getWords('sirayla', 'tumu');
      setAllWordsForQuiz(all);
      setPickExample(null);
      Alert.alert('Eklendi', `"${en}" kelimeler listenize eklendi.`);
    } catch (e: any) {
      Alert.alert('Hata', e?.message || 'Kelime eklenemedi.');
    } finally {
      setPickSaving(false);
    }
  };

  const handleSaveOnlineExample = async (english: string, turkish: string) => {
    if (!currentWord?.id) return;
    await updateWordExamples(currentWord.id, english, turkish);
    setWords((prev) =>
      prev.map((w, i) =>
        i === currentIndex
          ? { ...w, ingilizceOrnekCumle: english, ornekCumleTurkcesi: turkish }
          : w
      )
    );
    Alert.alert('Kaydedildi', 'Örnek cümle kelimenin üzerine kaydedildi.');
  };

  const masteryInfo =
    MASTERY_LABELS[Math.min(3, Math.max(0, currentWord?.ustalikSeviyesi ?? 0))];
  const promptText = currentWord
    ? direction === 'en-tr'
      ? currentWord.ingilizceKelime
      : currentWord.turkceKarsiligi
    : '';
  const answerText = currentWord
    ? direction === 'en-tr'
      ? currentWord.turkceKarsiligi
      : currentWord.ingilizceKelime
    : '';
  const promptSentence = currentWord
    ? direction === 'en-tr'
      ? currentWord.ingilizceOrnekCumle
      : currentWord.ornekCumleTurkcesi
    : '';
  const answerSentence = currentWord
    ? direction === 'en-tr'
      ? currentWord.ornekCumleTurkcesi
      : currentWord.ingilizceOrnekCumle
    : '';

  const progressPct = words.length > 0 ? ((currentIndex + 1) / words.length) * 100 : 0;

  return (
    <ScrollView style={[styles.root, { backgroundColor: colors.bg }]} contentContainerStyle={styles.scrollContent}>
      {/* Üst Başlık ve İstatistik */}
      <View style={styles.topSummary}>
        <View style={{ flex: 1, marginRight: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text style={[styles.screenTitle, { color: colors.text }]}>
              {direction === 'en-tr' ? `${language.name} → Türkçe` : `Türkçe → ${language.name}`}
            </Text>
            {sessionStreak >= 2 && (
              <View style={[styles.streakPill, isDark && { backgroundColor: '#451a03', borderColor: '#b45309' }]}>
                <Ionicons name="flame" size={12} color="#f59e0b" />
                <Text style={[styles.streakText, isDark && { color: '#fcd34d' }]}>{sessionStreak} seri</Text>
              </View>
            )}
          </View>
          <Text style={[styles.screenSub, { color: colors.textMuted }]}>
            {words.length > 0
              ? `Kelime ${currentIndex + 1} / ${words.length} • Öğrenilen: ${masteredCount}${sessionKnown > 0 ? ` • +${sessionKnown}` : ''}`
              : 'Kayıtlı kelime bulunamadı'}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={[
              styles.dictIconBtn,
              {
                backgroundColor: isDark ? '#1e293b' : '#ffffff',
                borderColor: colors.border,
              },
            ]}
            onPress={() => {
              setDictDirection(direction === 'en-tr' ? 'target-to-tr' : 'tr-to-target');
              setDictError(null);
              setDictModalVisible(true);
            }}
            accessibilityLabel="Hızlı Sözlük"
          >
            <Ionicons name="book-outline" size={18} color={isDark ? '#60a5fa' : '#2563eb'} />
          </TouchableOpacity>
          <View style={[styles.modePill, { backgroundColor: isDark ? '#1e293b' : '#e2e8f0' }]}>
          <TouchableOpacity
            style={[styles.modeBtn, studyMode === 'card' && [styles.modeBtnActive, isDark && { backgroundColor: '#334155' }]]}
            onPress={() => {
              setStudyMode('card');
              setSelectedChoice(null);
              setQuizStarted(false);
              setQuizFinished(false);
            }}
          >
            <Text
              style={[
                styles.modeBtnText,
                { color: colors.textMuted },
                studyMode === 'card' && [styles.modeBtnTextActive, isDark && { color: '#93c5fd' }],
              ]}
            >
              Kart
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeBtn, studyMode === 'write' && [styles.modeBtnActive, isDark && { backgroundColor: '#334155' }]]}
            onPress={() => {
              setStudyMode('write');
              setIsRevealed(false);
              setSelectedChoice(null);
              setQuizStarted(false);
              setQuizFinished(false);
              setTypedAnswer('');
              setWriteChecked(null);
              setHintLevel(0);
            }}
          >
            <Text
              style={[
                styles.modeBtnText,
                { color: colors.textMuted },
                studyMode === 'write' && [styles.modeBtnTextActive, isDark && { color: '#93c5fd' }],
              ]}
            >
              Yazma
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeBtn, studyMode === 'quiz' && [styles.modeBtnActive, isDark && { backgroundColor: '#334155' }]]}
            onPress={() => {
              setStudyMode('quiz');
              setIsRevealed(false);
              setSelectedChoice(null);
              setQuizStarted(false);
              setQuizFinished(false);
              setQuizCorrect(0);
              setQuizWrong(0);
            }}
          >
            <Text
              style={[
                styles.modeBtnText,
                { color: colors.textMuted },
                studyMode === 'quiz' && [styles.modeBtnTextActive, isDark && { color: '#93c5fd' }],
              ]}
            >
              Test
            </Text>
          </TouchableOpacity>
        </View>
        </View>
      </View>

      <View style={[styles.progressTrack, { backgroundColor: isDark ? '#1e293b' : '#e2e8f0' }]}>
        <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
      </View>

      {/* Filtre ve Sıralama Çipleri */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll}>
        {(
          [
            { key: 'tumu', label: 'Tümü' },
            { key: 'listemdekiler', label: 'Listemdekiler' },
            { key: 'ogrenilmemis', label: 'Öğrenilmemiş' },
            { key: 'ogrenilen', label: 'Öğrenilen' },
          ] as { key: FilterMode; label: string }[]
        ).map((f) => (
          <TouchableOpacity
            key={f.key}
            style={[
              styles.chip,
              { backgroundColor: colors.card, borderColor: colors.border },
              filterMode === f.key && styles.chipActive,
            ]}
            onPress={() => setFilterMode(f.key)}
          >
            <Text
              style={[
                styles.chipText,
                { color: colors.textSub },
                filterMode === f.key && styles.chipTextActive,
              ]}
            >
              {f.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll}>
        {(
          [
            { key: 'oncelik', label: 'Akıllı Öncelik' },
            { key: 'sirayla', label: 'Sırayla' },
            { key: 'alfabetik', label: 'Alfabetik' },
            { key: 'karisik', label: 'Karışık' },
          ] as { key: OrderMode; label: string }[]
        ).map((o) => (
          <TouchableOpacity
            key={o.key}
            style={[
              styles.chip,
              { backgroundColor: colors.card, borderColor: colors.border },
              order === o.key && styles.chipSecondaryActive,
            ]}
            onPress={() => setOrder(o.key)}
          >
            <Text
              style={[
                styles.chipText,
                { color: colors.textSub },
                order === o.key && styles.chipTextActive,
              ]}
            >
              {o.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {(studyMode === 'card' || studyMode === 'write') && (
        <View style={[styles.switchRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.switchLabel, { color: colors.textSub }]}>Örnek cümleyi baştan göster</Text>
          <Switch value={showExampleFirst} onValueChange={setShowExampleFirst} />
        </View>
      )}

      {/* Ana Çalışma Kartı */}
      {!currentWord ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.card }]}>
          <Ionicons name="book-outline" size={44} color="#94a3b8" />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>Bu filtrede kelime yok</Text>
          <Text style={[styles.emptySub, { color: colors.textMuted }]}>
            "Kelimeler" veya "Ayarlar" sekmesinden kelime ekleyebilir ya da filtreyi değiştirebilirsiniz.
          </Text>
        </View>
      ) : (
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.cardHeaderRow}>
            <View style={[styles.masteryBadge, { backgroundColor: masteryInfo.bg }]}>
              <Text style={[styles.masteryText, { color: masteryInfo.color }]}>
                {masteryInfo.label} • D:{currentWord.dogruSayisi ?? 0} / Y:{currentWord.yanlisSayisi ?? 0}
              </Text>
            </View>
            <View style={styles.cardTools}>
              <TouchableOpacity
                style={[styles.iconCircle, { backgroundColor: colors.cardAlt }]}
                onPress={() => speakWord(currentWord.ingilizceKelime, language.speechLang)}
              >
                <Ionicons name="volume-high-outline" size={16} color={isDark ? '#60a5fa' : '#2563eb'} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.iconCircle, { backgroundColor: colors.cardAlt }]}
                onPress={handleToggleList}
              >
                <Ionicons
                  name={currentWord.listemdeMi ? 'bookmark' : 'bookmark-outline'}
                  size={18}
                  color={currentWord.listemdeMi ? '#f59e0b' : colors.textMuted}
                />
              </TouchableOpacity>
            </View>
          </View>

          {studyMode === 'card' ? (
            <>
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.flashArea, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                onPress={() => {
                  triggerHaptic('light');
                  setIsRevealed((v) => !v);
                }}
              >
                <Text style={[styles.promptWord, { color: colors.text }]}>{promptText}</Text>
                {(showExampleFirst || isRevealed) && !!promptSentence && (
                  <Text style={[styles.promptSentence, { color: colors.textMuted }]}>{promptSentence}</Text>
                )}

                {isRevealed && (
                  <View style={[styles.answerBox, { borderTopColor: colors.border }]}>
                    <Text style={[styles.answerWord, isDark && { color: '#4ade80' }]}>{answerText}</Text>
                    {!!answerSentence && (
                      <Text style={[styles.answerSentence, { color: colors.textSub }]}>{answerSentence}</Text>
                    )}
                  </View>
                )}
              </TouchableOpacity>
            </>
          ) : studyMode === 'write' ? (
            <View style={styles.writeBox}>
              <View style={[styles.writePromptBox, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}>
                <Text style={[styles.promptWord, { color: colors.text }]}>{promptText}</Text>
                {(showExampleFirst || writeChecked !== null) && !!promptSentence && (
                  <Text style={[styles.promptSentence, { color: colors.textMuted }]}>{promptSentence}</Text>
                )}
                {hintLevel > 0 && writeChecked === null && (
                  <View style={[styles.hintMaskPill, isDark && { backgroundColor: '#1e3a8a' }]}>
                    <Ionicons name="bulb-outline" size={13} color={isDark ? '#93c5fd' : '#1d4ed8'} />
                    <Text style={[styles.hintMaskText, isDark && { color: '#dbeafe' }]}>
                      {buildHintMask(answerText, hintLevel)}
                    </Text>
                  </View>
                )}
              </View>

              <TextInput
                ref={writeInputRef}
                style={[
                  styles.writeInput,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor:
                      writeChecked === 'correct'
                        ? '#16a34a'
                        : writeChecked === 'wrong'
                        ? '#dc2626'
                        : colors.border,
                    color: colors.text,
                  },
                ]}
                value={typedAnswer}
                onChangeText={setTypedAnswer}
                placeholder={
                  direction === 'en-tr' ? 'Türkçe karşılığını yazın...' : `${language.name} karşılığını yazın...`
                }
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                editable={writeChecked === null}
                onSubmitEditing={handleCheckWrittenAnswer}
                returnKeyType="done"
              />

              {writeChecked !== null && (
                <View
                  style={[
                    styles.writeResultBanner,
                    writeChecked === 'correct'
                      ? { backgroundColor: isDark ? '#052e16' : '#dcfce7', borderColor: '#16a34a' }
                      : { backgroundColor: isDark ? '#450a0a' : '#fee2e2', borderColor: '#dc2626' },
                  ]}
                >
                  <Ionicons
                    name={writeChecked === 'correct' ? 'checkmark-circle' : 'close-circle'}
                    size={20}
                    color={writeChecked === 'correct' ? '#16a34a' : '#dc2626'}
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '800',
                        color:
                          writeChecked === 'correct'
                            ? isDark
                              ? '#4ade80'
                              : '#15803d'
                            : isDark
                            ? '#fca5a5'
                            : '#b91c1c',
                      }}
                    >
                      {writeChecked === 'correct' ? 'Doğru!' : 'Yanlış — Doğru cevap:'}
                    </Text>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text, marginTop: 2 }}>
                      {answerText}
                    </Text>
                    {!!answerSentence && (
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
                        {answerSentence}
                      </Text>
                    )}
                  </View>
                </View>
              )}

              <View style={styles.reviewRow}>
                {writeChecked === null ? (
                  <>
                    <TouchableOpacity
                      style={[
                        styles.reviewBtn,
                        { backgroundColor: colors.cardAlt, borderWidth: 1, borderColor: colors.border },
                      ]}
                      onPress={() => {
                        triggerHaptic('light');
                        setHintLevel((h) => h + 1);
                      }}
                    >
                      <Ionicons name="bulb-outline" size={17} color="#f59e0b" />
                      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textSub }}>İpucu</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.reviewBtn, { backgroundColor: '#2563eb' }]}
                      onPress={handleCheckWrittenAnswer}
                    >
                      <Ionicons name="checkmark-done" size={18} color="#fff" />
                      <Text style={styles.reviewKnownText}>Kontrol Et</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    style={[styles.reviewBtn, styles.reviewKnownBtn]}
                    onPress={handleCheckWrittenAnswer}
                  >
                    <Text style={styles.reviewKnownText}>Sonraki Kelime →</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ) : !quizStarted ? (
            <View style={styles.quizStartBox}>
              <Ionicons name="help-circle-outline" size={44} color={isDark ? '#60a5fa' : '#2563eb'} />
              <Text style={[styles.quizStartTitle, { color: colors.text }]}>Test Modu</Text>
              <Text style={[styles.quizStartDesc, { color: colors.textMuted }]}>
                {words.length} kelime hazır ({direction === 'en-tr' ? `${language.name} → Türkçe` : `Türkçe → ${language.name}`}).
                Teste başladığınızda doğru/yanlış sayaçları sıfırlanır ve test sonunda geçmişe kaydedilir.
              </Text>
              <TouchableOpacity style={styles.quizStartBtn} onPress={handleStartQuiz}>
                <Ionicons name="play" size={18} color="#fff" />
                <Text style={styles.quizStartBtnText}>Teste Başla</Text>
              </TouchableOpacity>
            </View>
          ) : quizFinished ? (
            <View style={styles.quizStartBox}>
              <Ionicons name="trophy-outline" size={44} color="#16a34a" />
              <Text style={[styles.quizStartTitle, { color: colors.text }]}>Test Tamamlandı</Text>
              <View style={styles.quizSummaryRow}>
                <View style={[styles.quizStatPill, { backgroundColor: '#dcfce7' }]}>
                  <Text style={[styles.quizStatText, { color: '#15803d' }]}>
                    Doğru: {quizCorrect}
                  </Text>
                </View>
                <View style={[styles.quizStatPill, { backgroundColor: '#fee2e2' }]}>
                  <Text style={[styles.quizStatText, { color: '#dc2626' }]}>
                    Yanlış: {quizWrong}
                  </Text>
                </View>
                <View style={[styles.quizStatPill, { backgroundColor: '#dbeafe' }]}>
                  <Text style={[styles.quizStatText, { color: '#1d4ed8' }]}>
                    Başarı: %
                    {quizCorrect + quizWrong > 0
                      ? Math.round((quizCorrect / (quizCorrect + quizWrong)) * 100)
                      : 0}
                  </Text>
                </View>
              </View>
              <TouchableOpacity style={styles.quizStartBtn} onPress={handleStartQuiz}>
                <Ionicons name="refresh" size={18} color="#fff" />
                <Text style={styles.quizStartBtnText}>Yeni Test Başlat</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.quizBox}>
              <View style={styles.quizLiveBar}>
                <View style={styles.quizLiveStats}>
                  <View style={[styles.quizStatPill, { backgroundColor: '#dcfce7' }]}>
                    <Text style={[styles.quizStatText, { color: '#15803d' }]}>
                      D: {quizCorrect}
                    </Text>
                  </View>
                  <View style={[styles.quizStatPill, { backgroundColor: '#fee2e2' }]}>
                    <Text style={[styles.quizStatText, { color: '#dc2626' }]}>
                      Y: {quizWrong}
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={[styles.quizFinishEarlyBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                  onPress={() => handleFinishQuiz(quizCorrect, quizWrong)}
                >
                  <Text style={[styles.quizFinishEarlyText, { color: colors.textSub }]}>Testi Bitir</Text>
                </TouchableOpacity>
              </View>

              <Text style={[styles.promptWord, { color: colors.text }]}>{promptText}</Text>
              <Text style={[styles.quizSub, { color: colors.textMuted }]}>Doğru karşılığı seçin:</Text>
              <View style={styles.quizOptions}>
                {quizOptions.map((opt) => {
                  const correctVal = answerText.trim();
                  const isPicked = selectedChoice !== null && selectedChoice.trim() === opt.trim();
                  const isCorrectOpt = opt.trim() === correctVal;
                  const showResult = selectedChoice !== null;

                  let bg = colors.cardAlt;
                  let border = colors.border;
                  let txtColor = colors.text;
                  if (showResult && isCorrectOpt) {
                    bg = isDark ? '#052e16' : '#dcfce7';
                    border = '#16a34a';
                    txtColor = isDark ? '#4ade80' : '#166534';
                  } else if (showResult && isPicked && !isCorrectOpt) {
                    bg = isDark ? '#450a0a' : '#fee2e2';
                    border = '#dc2626';
                    txtColor = isDark ? '#fca5a5' : '#991b1b';
                  }

                  return (
                    <TouchableOpacity
                      key={opt}
                      style={[styles.quizOptionBtn, { backgroundColor: bg, borderColor: border }]}
                      disabled={selectedChoice !== null}
                      onPress={() => handleQuizSelect(opt)}
                    >
                      <Text style={[styles.quizOptionText, { color: txtColor }]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {selectedChoice !== null && (
                <TouchableOpacity
                  style={[styles.reviewBtn, styles.reviewKnownBtn, { marginTop: 12, width: '100%' }]}
                  onPress={() => {
                    if (currentIndex + 1 >= words.length) {
                      handleFinishQuiz(quizCorrect, quizWrong);
                    } else {
                      goToIndex(currentIndex + 1);
                    }
                  }}
                >
                  <Text style={styles.reviewKnownText}>
                    {currentIndex + 1 >= words.length ? 'Testi Bitir ve Kaydet' : 'Sonraki Soru →'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Önceki / Örnek Cümle Öner / Sonraki */}
          <View style={styles.navRow}>
            <TouchableOpacity
              style={[styles.navBtn, { backgroundColor: colors.cardAlt, borderWidth: 1, borderColor: colors.border }]}
              onPress={() => goToIndex(currentIndex - 1)}
            >
              <Ionicons name="chevron-back" size={18} color={colors.textSub} />
              <Text style={[styles.navBtnText, { color: colors.textSub }]}>Önceki</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.onlineCompactBtn,
                isDark && { backgroundColor: '#2e1065', borderColor: '#5b21b6' },
              ]}
              onPress={handleOpenOnlineExamples}
              accessibilityLabel="Online Örnek Cümle Öner"
            >
              <Ionicons name="sparkles-outline" size={18} color={isDark ? '#c4b5fd' : '#7c3aed'} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.navBtn, { backgroundColor: colors.cardAlt, borderWidth: 1, borderColor: colors.border }]}
              onPress={() => goToIndex(currentIndex + 1)}
            >
              <Text style={[styles.navBtnText, { color: colors.textSub }]}>Sonraki</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textSub} />
            </TouchableOpacity>
          </View>

          {studyMode === 'card' && (
            <View style={[styles.reviewRow, { justifyContent: 'space-between' }]}>
              <TouchableOpacity
                style={[
                  styles.reviewBtn,
                  styles.reviewAgainBtn,
                  { flex: 0, width: '38%' },
                  isDark && { backgroundColor: '#450a0a', borderColor: '#991b1b' },
                ]}
                onPress={() => handleReview(false)}
              >
                <Ionicons name="refresh" size={18} color={isDark ? '#fca5a5' : '#dc2626'} />
                <Text style={[styles.reviewAgainText, isDark && { color: '#fca5a5' }]}>Tekrar Et</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.reviewBtn, styles.reviewKnownBtn, { flex: 0, width: '38%' }]}
                onPress={() => handleReview(true)}
              >
                <Ionicons name="checkmark-circle" size={18} color="#fff" />
                <Text style={styles.reviewKnownText}>Biliyorum</Text>
              </TouchableOpacity>
            </View>
          )}

          {Platform.OS === 'web' && (
            <Text style={[styles.shortcutHint, { color: colors.textMuted }]}>
              {studyMode === 'card'
                ? 'Kısayollar: Boşluk (Çevir) • ← / → (Geç) • 1 (Tekrar) • 2 (Biliyorum)'
                : studyMode === 'write'
                ? 'Kısayol: Enter ile kontrol et ve sonraki kelimeye geç'
                : 'Kısayollar: 1–4 (Seçenek) • Enter/Boşluk (Sonraki)'}
            </Text>
          )}
        </View>
      )}

      {/* Online Örnek Cümleler Modalı */}
      <Modal
        visible={onlineModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setOnlineModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: colors.text }]}>Online Örnek Cümleler</Text>
                <Text style={[styles.modalSub, isDark && { color: '#c4b5fd' }]}>{currentWord?.ingilizceKelime}</Text>
              </View>
              <TouchableOpacity onPress={() => setOnlineModalVisible(false)}>
                <Ionicons name="close" size={24} color={colors.textSub} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 430 }} contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
              {onlineLoading && (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="large" color="#7c3aed" />
                  <Text style={{ color: '#64748b', marginTop: 10 }}>
                    Örnek cümleler getiriliyor...
                  </Text>
                </View>
              )}

              {onlineError && (
                <View style={styles.errorCard}>
                  <Text style={styles.errorText}>{onlineError}</Text>
                  <TouchableOpacity
                    style={styles.settingsLinkBtn}
                    onPress={() => {
                      setOnlineModalVisible(false);
                      router.push('/ayarlar' as any);
                    }}
                  >
                    <Ionicons name="key-outline" size={15} color="#1d4ed8" />
                    <Text style={styles.settingsLinkText}>Ayarlar'dan API Anahtarı Gir</Text>
                  </TouchableOpacity>
                </View>
              )}

              {onlineResult && (
                <>
                  {(onlineResult.phonetic || onlineResult.partOfSpeech) && (
                    <View style={styles.metaRow}>
                      {onlineResult.phonetic && (
                        <Text style={styles.metaBadge}>{onlineResult.phonetic}</Text>
                      )}
                      {onlineResult.partOfSpeech && (
                        <Text style={styles.metaBadge}>{onlineResult.partOfSpeech}</Text>
                      )}
                    </View>
                  )}

                  {onlineResult.memoryTip && (
                    <View style={styles.tipBox}>
                      <Ionicons name="bulb-outline" size={18} color="#b45309" />
                      <Text style={styles.tipText}>{onlineResult.memoryTip}</Text>
                    </View>
                  )}

                  {onlineResult.examples.map((ex, i) => (
                    <View
                      key={i}
                      style={[
                        styles.exampleItem,
                        { backgroundColor: colors.cardAlt, borderColor: colors.border },
                      ]}
                    >
                      <View style={styles.exampleTop}>
                        <Text style={[styles.exampleSource, { color: colors.textMuted }]}>{ex.source}</Text>
                        <TouchableOpacity onPress={() => speakWord(ex.english, language.speechLang)}>
                          <Ionicons name="volume-high-outline" size={18} color={isDark ? '#60a5fa' : '#2563eb'} />
                        </TouchableOpacity>
                      </View>
                      <Text style={[styles.exampleEn, { color: colors.text }]}>{ex.english}</Text>
                      {!!ex.turkish && (
                        <Text style={[styles.exampleTr, { color: colors.textSub }]}>{ex.turkish}</Text>
                      )}
                      <View style={styles.exampleActionsRow}>
                        {currentWord?.id && (
                          <TouchableOpacity
                            style={styles.saveExBtn}
                            onPress={() => handleSaveOnlineExample(ex.english, ex.turkish)}
                          >
                            <Ionicons name="bookmark-outline" size={14} color="#15803d" />
                            <Text style={styles.saveExText}>Kelimeye Örnek Kaydet</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.pickWordBtn}
                          onPress={() => handleOpenPickFromExample(ex.english, ex.turkish)}
                        >
                          <Ionicons name="add-circle-outline" size={14} color="#1d4ed8" />
                          <Text style={styles.pickWordBtnText}>Cümleden Kelime Ekle</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </>
              )}

              {pickExample && (
                <View style={styles.pickCard}>
                  <View style={styles.pickCardHeader}>
                    <Text style={styles.pickCardTitle}>Cümleden Kelime / İfade Seç</Text>
                    <TouchableOpacity onPress={() => setPickExample(null)}>
                      <Text style={styles.pickCancelText}>Vazgeç</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.pickHint}>
                    Tek kelime için dokunun, ifade seçmek için başlangıç ve bitiş kelimesine dokunun:
                  </Text>
                  <View style={styles.tokenWrap}>
                    {pickExample.english
                      .split(/\s+/)
                      .filter(Boolean)
                      .map((tok, idx, arr) => {
                        const isSelected =
                          pickStartIdx !== null &&
                          pickEndIdx !== null &&
                          idx >= pickStartIdx &&
                          idx <= pickEndIdx;
                        return (
                          <TouchableOpacity
                            key={`${tok}-${idx}`}
                            style={[styles.tokenChip, isSelected && styles.tokenChipActive]}
                            onPress={() => handleTapExampleToken(idx, arr)}
                          >
                            <Text style={[styles.tokenText, isSelected && styles.tokenTextActive]}>
                              {tok}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                  </View>

                  {!!pickExample.turkish && (
                    <Text style={styles.pickTrHint}>Cümle çevirisi: {pickExample.turkish}</Text>
                  )}

                  <Text style={styles.pickInputLabel}>{language.name} Kelime / İfade *</Text>
                  <TextInput
                    style={styles.pickInput}
                    value={pickEnWord}
                    onChangeText={setPickEnWord}
                    placeholder="Örn: look forward to"
                    autoCapitalize="none"
                  />

                  <Text style={styles.pickInputLabel}>Türkçe Karşılığı *</Text>
                  <TextInput
                    style={styles.pickInput}
                    value={pickTrWord}
                    onChangeText={setPickTrWord}
                    placeholder="Türkçe anlamını yazın..."
                  />

                  <View style={styles.pickSwitchRow}>
                    <Text style={styles.pickSwitchLabel}>Listeme de ekle</Text>
                    <Switch value={pickAddToList} onValueChange={setPickAddToList} />
                  </View>

                  <TouchableOpacity
                    style={styles.pickSaveBtn}
                    onPress={handleAddPickedWord}
                    disabled={pickSaving}
                  >
                    <Ionicons name="checkmark-circle" size={17} color="#fff" />
                    <Text style={styles.pickSaveBtnText}>
                      {pickSaving ? 'Ekleniyor...' : 'Uygulamaya Ekle'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
      {/* Hızlı Sözlük Popup Modalı */}
      <Modal
        visible={dictModalVisible}
        animationType="fade"
        transparent
        onRequestClose={() => setDictModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: colors.text }]}>Hızlı Sözlük</Text>
                <Text style={[styles.modalSub, { color: isDark ? '#93c5fd' : '#2563eb' }]}>
                  {language.name} ↔ Türkçe
                </Text>
              </View>
              <TouchableOpacity onPress={() => setDictModalVisible(false)}>
                <Ionicons name="close" size={24} color={colors.textSub} />
              </TouchableOpacity>
            </View>

            <View style={styles.dictDirRow}>
              <TouchableOpacity
                style={[
                  styles.dictDirChip,
                  { backgroundColor: colors.cardAlt, borderColor: colors.border },
                  dictDirection === 'target-to-tr' && styles.chipActive,
                ]}
                onPress={() => setDictDirection('target-to-tr')}
              >
                <Text
                  style={[
                    styles.dictDirText,
                    { color: colors.textSub },
                    dictDirection === 'target-to-tr' && styles.chipTextActive,
                  ]}
                >
                  {language.short} → TR
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.dictDirChip,
                  { backgroundColor: colors.cardAlt, borderColor: colors.border },
                  dictDirection === 'tr-to-target' && styles.chipActive,
                ]}
                onPress={() => setDictDirection('tr-to-target')}
              >
                <Text
                  style={[
                    styles.dictDirText,
                    { color: colors.textSub },
                    dictDirection === 'tr-to-target' && styles.chipTextActive,
                  ]}
                >
                  TR → {language.short}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.dictSearchRow}>
              <TextInput
                style={[
                  styles.dictInput,
                  { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                ]}
                value={dictQuery}
                onChangeText={setDictQuery}
                placeholder={
                  dictDirection === 'target-to-tr'
                    ? `${language.name} kelime veya ifade...`
                    : 'Türkçe kelime veya ifade...'
                }
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                returnKeyType="search"
                onSubmitEditing={handleLookupDictionary}
              />
              <TouchableOpacity
                style={styles.dictSearchBtn}
                onPress={handleLookupDictionary}
                disabled={dictLoading}
              >
                {dictLoading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Ionicons name="search" size={18} color="#fff" />
                )}
              </TouchableOpacity>
            </View>

            {dictError && (
              <View
                style={[
                  styles.errorCard,
                  isDark && { backgroundColor: '#450a0a', borderColor: '#991b1b' },
                ]}
              >
                <Text style={[styles.errorText, isDark && { color: '#fca5a5' }]}>{dictError}</Text>
              </View>
            )}

            {dictResult && (
              <View
                style={[
                  styles.dictResultBox,
                  { backgroundColor: colors.cardAlt, borderColor: colors.border },
                ]}
              >
                <View style={styles.dictResultTop}>
                  <Text style={[styles.dictResultMode, { color: colors.textMuted }]}>
                    {dictResult.usedMode}
                  </Text>
                  <TouchableOpacity
                    onPress={() =>
                      speakWord(
                        dictResult.direction === 'target-to-tr'
                          ? dictResult.query
                          : dictResult.translation,
                        language.speechLang
                      )
                    }
                  >
                    <Ionicons name="volume-high-outline" size={20} color={isDark ? '#60a5fa' : '#2563eb'} />
                  </TouchableOpacity>
                </View>
                <Text style={[styles.dictResultSource, { color: colors.textSub }]}>
                  {dictResult.query}
                </Text>
                <Text style={[styles.dictResultTarget, { color: isDark ? '#4ade80' : '#15803d' }]}>
                  {dictResult.translation}
                </Text>
                <TouchableOpacity
                  style={styles.dictAddBtn}
                  onPress={handleAddDictWordToList}
                  disabled={dictAdding}
                >
                  <Ionicons name="add-circle-outline" size={16} color="#fff" />
                  <Text style={styles.dictAddBtnText}>
                    {dictAdding ? 'Ekleniyor...' : 'Kelimelerime Ekle'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f1f5f9' },
  scrollContent: { padding: 16, paddingBottom: 36, maxWidth: 680, width: '100%', alignSelf: 'center' },
  topSummary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  screenTitle: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  screenSub: { fontSize: 12, color: '#64748b', marginTop: 2 },
  modePill: {
    flexDirection: 'row',
    backgroundColor: '#e2e8f0',
    borderRadius: 10,
    padding: 3,
  },
  modeBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  modeBtnActive: { backgroundColor: '#fff' },
  modeBtnText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  modeBtnTextActive: { color: '#1e3a8a', fontWeight: '700' },
  progressTrack: {
    height: 6,
    backgroundColor: '#e2e8f0',
    borderRadius: 99,
    overflow: 'hidden',
    marginBottom: 12,
  },
  progressFill: { height: '100%', backgroundColor: '#2563eb' },
  chipScroll: { marginBottom: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    marginRight: 8,
  },
  chipActive: { backgroundColor: '#2563eb', borderColor: '#2563eb' },
  chipSecondaryActive: { backgroundColor: '#0f766e', borderColor: '#0f766e' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTextActive: { color: '#fff' },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  switchLabel: { fontSize: 13, fontWeight: '600', color: '#334155' },
  emptyCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 30,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#1e293b' },
  emptySub: { fontSize: 13, color: '#64748b', textAlign: 'center' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 18,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
    gap: 14,
  },
  cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  masteryBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99 },
  masteryText: { fontSize: 11, fontWeight: '700' },
  cardTools: { flexDirection: 'row', gap: 8 },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flashArea: {
    minHeight: 170,
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 18,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
  },
  promptWord: { fontSize: 18, fontWeight: '800', color: '#0f172a', textAlign: 'center' },
  promptSentence: { fontSize: 14, color: '#475569', textAlign: 'center', fontStyle: 'italic' },
  revealHint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  revealHintText: { fontSize: 13, color: '#2563eb', fontWeight: '600' },
  answerBox: {
    width: '100%',
    borderTopWidth: 1,
    borderTopColor: '#cbd5e1',
    paddingTop: 12,
    alignItems: 'center',
    gap: 6,
  },
  answerWord: { fontSize: 17, fontWeight: '700', color: '#15803d', textAlign: 'center' },
  answerSentence: { fontSize: 13, color: '#334155', textAlign: 'center' },
  reviewRow: { flexDirection: 'row', gap: 10 },
  reviewBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
  },
  reviewAgainBtn: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' },
  reviewAgainText: { color: '#dc2626', fontWeight: '700', fontSize: 14 },
  reviewKnownBtn: { backgroundColor: '#16a34a' },
  reviewKnownText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  quizBox: { alignItems: 'center', gap: 10 },
  quizStartBox: {
    alignItems: 'center',
    paddingVertical: 18,
    paddingHorizontal: 10,
    gap: 12,
  },
  quizStartTitle: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  quizStartDesc: { fontSize: 13, color: '#475569', textAlign: 'center', lineHeight: 19 },
  quizStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#2563eb',
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 4,
  },
  quizStartBtnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  quizSummaryRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' },
  quizLiveBar: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  quizLiveStats: { flexDirection: 'row', gap: 8 },
  quizStatPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99 },
  quizStatText: { fontSize: 12, fontWeight: '800' },
  quizFinishEarlyBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  quizFinishEarlyText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  quizSub: { fontSize: 13, color: '#64748b', fontWeight: '600' },
  quizOptions: { width: '100%', gap: 8 },
  quizOptionBtn: {
    width: '100%',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  quizOptionText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  onlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#f5f3ff',
    borderWidth: 1,
    borderColor: '#ddd6fe',
  },
  onlineBtnText: { color: '#6d28d9', fontWeight: '700', fontSize: 14 },
  navRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginBottom: 14 },
  navBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
  },
  navBtnText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 18,
    maxWidth: 540,
    width: '100%',
    alignSelf: 'center',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  modalSub: { fontSize: 14, fontWeight: '700', color: '#7c3aed' },
  centerBox: { alignItems: 'center', paddingVertical: 28 },
  errorCard: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  errorText: { color: '#b91c1c', fontSize: 13, fontWeight: '600' },
  settingsLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  settingsLinkText: { color: '#1d4ed8', fontWeight: '700', fontSize: 12 },
  metaRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  metaBadge: {
    backgroundColor: '#f1f5f9',
    color: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    fontSize: 12,
    fontWeight: '700',
  },
  tipBox: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#fef3c7',
    borderRadius: 10,
    padding: 10,
    alignItems: 'flex-start',
  },
  tipText: { flex: 1, fontSize: 13, color: '#92400e', fontWeight: '600' },
  exampleItem: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 12,
    gap: 6,
  },
  exampleTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  exampleSource: { fontSize: 11, fontWeight: '700', color: '#64748b' },
  exampleEn: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  exampleTr: { fontSize: 13, color: '#475569' },
  saveExBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    marginTop: 4,
    backgroundColor: '#dcfce7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  saveExText: { fontSize: 12, fontWeight: '700', color: '#15803d' },
  exampleActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  pickWordBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#bfdbfe',
  },
  pickWordBtnText: { fontSize: 12, fontWeight: '700', color: '#1d4ed8' },
  pickCard: {
    backgroundColor: '#eff6ff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#93c5fd',
    padding: 12,
    gap: 8,
  },
  pickCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pickCardTitle: { fontSize: 14, fontWeight: '800', color: '#1e3a8a' },
  pickCancelText: { fontSize: 12, fontWeight: '700', color: '#dc2626' },
  pickHint: { fontSize: 12, color: '#334155' },
  tokenWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tokenChip: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  tokenChipActive: { backgroundColor: '#2563eb', borderColor: '#2563eb' },
  tokenText: { fontSize: 13, fontWeight: '600', color: '#0f172a' },
  tokenTextActive: { color: '#fff', fontWeight: '700' },
  pickTrHint: { fontSize: 12, color: '#475569', fontStyle: 'italic' },
  pickInputLabel: { fontSize: 12, fontWeight: '700', color: '#1e293b', marginTop: 2 },
  pickInput: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: '#0f172a',
  },
  pickSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickSwitchLabel: { fontSize: 13, fontWeight: '600', color: '#334155' },
  pickSaveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 10,
  },
  pickSaveBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  streakPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
  },
  streakText: { fontSize: 11, fontWeight: '800', color: '#b45309' },
  writeBox: { gap: 10 },
  writePromptBox: {
    minHeight: 110,
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  hintMaskPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    marginTop: 4,
  },
  hintMaskText: { fontSize: 13, fontWeight: '800', color: '#1d4ed8', letterSpacing: 1 },
  writeInput: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    fontWeight: '600',
  },
  writeResultBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
  },
  shortcutHint: {
    fontSize: 11,
    textAlign: 'center',
    marginTop: 2,
  },
  dictIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineCompactBtn: {
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#f5f3ff',
    borderWidth: 1,
    borderColor: '#ddd6fe',
  },
  dictDirRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  dictDirChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  dictDirText: {
    fontSize: 13,
    fontWeight: '700',
  },
  dictSearchRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  dictInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  dictSearchBtn: {
    width: 46,
    borderRadius: 10,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dictResultBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  dictResultTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dictResultMode: {
    fontSize: 11,
    fontWeight: '700',
  },
  dictResultSource: {
    fontSize: 14,
    fontWeight: '600',
  },
  dictResultTarget: {
    fontSize: 20,
    fontWeight: '800',
  },
  dictAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#16a34a',
    borderRadius: 10,
    paddingVertical: 9,
    marginTop: 4,
  },
  dictAddBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
});

import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { clearAndInsertWords, clearTestSessions, getTestSessions, getWords, resetAllProgress } from '@/database/db';
import { exportWordsToExcel, importWordsFromExcel } from '@/utils/excelUtils';
import { LEARNING_LANGUAGES } from '@/constants/languages';
import { useAppLanguage } from '@/contexts/LanguageContext';
import {
  fetchAvailableModels,
  getAiSettings,
  getDefaultModelForProvider,
  getReaderTranslateMode,
  getReaderViewMode,
  getSavedModelForProvider,
  saveAiSettings,
  saveReaderTranslateMode,
  saveReaderViewMode,
} from '@/services/exampleService';
import { AiModelOption, AiProviderType, ReaderTranslateMode, ReaderViewMode, TestSessionType } from '@/types';
import { AppThemeMode, useAppTheme } from '@/contexts/ThemeContext';

export default function AyarlarScreen() {
  const { themeMode, setThemeMode, colors, isDark } = useAppTheme();
  const { language, setLanguageCode } = useAppLanguage();
  const [excelLoading, setExcelLoading] = useState(false);
  const [provider, setProvider] = useState<AiProviderType>('free');
  const [apiKey, setApiKey] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
  const [availableModels, setAvailableModels] = useState<AiModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readerTranslateMode, setReaderTranslateMode] = useState<ReaderTranslateMode>('google');
  const [readerViewMode, setReaderViewMode] = useState<ReaderViewMode>('paged');

  const [stats, setStats] = useState({
    total: 0,
    mastered: 0,
    learning: 0,
    inList: 0,
    accuracy: 0,
  });
  const [testSessions, setTestSessions] = useState<TestSessionType[]>([]);

  const loadModels = useCallback(
    async (targetProvider: AiProviderType, targetKey: string, currentModel?: string) => {
      if (targetProvider === 'free' || !targetKey.trim()) {
        setAvailableModels([]);
        setModelsError('');
        return;
      }
      setLoadingModels(true);
      setModelsError('');
      try {
        const list = await fetchAvailableModels(targetProvider, targetKey);
        setAvailableModels(list);
        if (list.length === 0) {
          setModelsError('Bu anahtar için uygun aktif model bulunamadı.');
        } else if (currentModel && !list.some((m) => m.id === currentModel)) {
          setSelectedModel(list[0].id);
        }
      } catch (e: any) {
        setAvailableModels([]);
        setModelsError(e?.message || 'Modeller listelenemedi.');
      } finally {
        setLoadingModels(false);
      }
    },
    []
  );

  const loadAll = useCallback(async () => {
    const [ai, words, sessions, rMode, vMode] = await Promise.all([
      getAiSettings(),
      getWords('sirayla', 'tumu'),
      getTestSessions(),
      getReaderTranslateMode(),
      getReaderViewMode(),
    ]);
    setTestSessions(sessions);
    setReaderTranslateMode(rMode);
    setReaderViewMode(vMode);
    setProvider(ai.provider);
    setApiKey(ai.apiKey);
    setSelectedModel(ai.model);
    if (ai.provider !== 'free' && ai.apiKey.trim()) {
      loadModels(ai.provider, ai.apiKey, ai.model);
    } else {
      setAvailableModels([]);
      setModelsError('');
    }

    const total = words.length;
    const mastered = words.filter((w) => (w.ustalikSeviyesi ?? 0) >= 3).length;
    const learning = words.filter((w) => {
      const lvl = w.ustalikSeviyesi ?? 0;
      return lvl > 0 && lvl < 3;
    }).length;
    const inList = words.filter((w) => w.listemdeMi).length;
    const totalRight = words.reduce((s, w) => s + (w.dogruSayisi ?? 0), 0);
    const totalWrong = words.reduce((s, w) => s + (w.yanlisSayisi ?? 0), 0);
    const totalReviews = totalRight + totalWrong;
    const accuracy = totalReviews > 0 ? Math.round((totalRight / totalReviews) * 100) : 0;

    setStats({ total, mastered, learning, inList, accuracy });
  }, [loadModels]);

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [loadAll])
  );

  const handleProviderChange = async (nextProvider: AiProviderType) => {
    setProvider(nextProvider);
    setAvailableModels([]);
    setModelsError('');
    if (nextProvider === 'free') {
      setSelectedModel('');
      return;
    }
    const savedModel = await getSavedModelForProvider(nextProvider);
    setSelectedModel(savedModel);
    if (apiKey.trim()) {
      loadModels(nextProvider, apiKey, savedModel);
    }
  };

  const handleSave = async () => {
    if ((provider === 'gemini' || provider === 'openai') && !apiKey.trim()) {
      Alert.alert('API Anahtarı Gerekli', 'Seçtiğiniz sağlayıcı için geçerli bir API anahtarı girin veya "Ücretsiz Sözlük" seçeneğini seçin.');
      return;
    }
    setSaving(true);
    try {
      const modelToSave = selectedModel || getDefaultModelForProvider(provider);
      await Promise.all([
        saveAiSettings(provider, apiKey, modelToSave),
        saveReaderTranslateMode(readerTranslateMode),
        saveReaderViewMode(readerViewMode),
      ]);
      Alert.alert('Kaydedildi', 'Online örnek cümle ve okuyucu çeviri ayarlarınız güncellendi.');
    } catch (e: any) {
      Alert.alert('Hata', e?.message || 'Ayarlar kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setApiKey('');
    setProvider('free');
    setSelectedModel('');
    setAvailableModels([]);
    setModelsError('');
    await saveAiSettings('free', '');
    Alert.alert('Temizlendi', 'API anahtarı temizlendi; ücretsiz online sözlük moduna geçildi.');
  };

  const handleResetProgress = () => {
    Alert.alert(
      'İlerlemeyi Sıfırla',
      'Tüm kelimelerin ustalık seviyesi ve doğru/yanlış sayıları sıfırlansın mı?',
      [
        { text: 'İptal', style: 'cancel' },
        {
          text: 'Sıfırla',
          style: 'destructive',
          onPress: async () => {
            await resetAllProgress();
            await loadAll();
            Alert.alert('Sıfırlandı', 'Tüm çalışma istatistikleri sıfırlandı.');
          },
        },
      ]
    );
  };

  const handleClearTestHistory = () => {
    Alert.alert(
      'Test Geçmişini Sıfırla',
      'Kayıtlı tüm test sonuçları silinsin mi?',
      [
        { text: 'İptal', style: 'cancel' },
        {
          text: 'Sıfırla',
          style: 'destructive',
          onPress: async () => {
            await clearTestSessions();
            setTestSessions([]);
            Alert.alert('Sıfırlandı', 'Test geçmişi temizlendi.');
          },
        },
      ]
    );
  };

  const handleExcelExport = async () => {
    try {
      setExcelLoading(true);
      const words = await getWords('sirayla');
      if (words.length === 0) {
        Alert.alert('Bilgi', 'Veritabanınız boş. İndirilecek kelime bulunamadı.');
        return;
      }
      await exportWordsToExcel(words);
      Alert.alert('Başarılı', 'Kelimeler başarıyla dışa aktarıldı / paylaşıldı.');
    } catch (error) {
      Alert.alert('Hata', 'Dışa aktarma işlemi başarısız oldu.');
      console.error(error);
    } finally {
      setExcelLoading(false);
    }
  };

  const handleExcelImport = () => {
    Alert.alert(
      'Emin misiniz?',
      "Excel yüklendiğinde mevcut veritabanınızdaki TÜM kelimeler silinecek ve sadece Excel'deki kelimeler kalacaktır. Bu işlem geri alınamaz.",
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Yükle',
          style: 'destructive',
          onPress: async () => {
            try {
              setExcelLoading(true);
              const newWords = await importWordsFromExcel();
              if (!newWords || newWords.length === 0) {
                return;
              }
              await clearAndInsertWords(newWords);
              await loadAll();
              Alert.alert('Başarılı', `${newWords.length} adet kelime veritabanına eklendi.`);
            } catch (error) {
              Alert.alert('Hata', 'İçe aktarma işlemi başarısız oldu. Lütfen doğru formatta bir Excel kullandığınızdan emin olun.');
              console.error(error);
            } finally {
              setExcelLoading(false);
            }
          },
        },
      ]
    );
  };

  const formatSessionDate = (iso: string) => {
    try {
      const d = new Date(iso);
      return d.toLocaleString('tr-TR', {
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

  return (
    <ScrollView style={[styles.root, { backgroundColor: colors.bg }]} contentContainerStyle={styles.content}>
      {/* Uygulama Teması */}
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>Görünüm / Tema</Text>
        <View style={styles.providerRow}>
          {(
            [
              { key: 'light', label: 'Açık Tema' },
              { key: 'dark', label: 'Koyu Tema' },
              { key: 'system', label: 'Sistem' },
            ] as { key: AppThemeMode; label: string }[]
          ).map((t) => (
            <TouchableOpacity
              key={t.key}
              style={[
                styles.providerChip,
                { backgroundColor: colors.cardAlt, borderColor: colors.border },
                themeMode === t.key && styles.providerChipActive,
              ]}
              onPress={() => setThemeMode(t.key)}
            >
              <Text
                style={[
                  styles.providerChipText,
                  { color: colors.textSub },
                  themeMode === t.key && styles.providerChipTextActive,
                ]}
              >
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Öğrenilen Dil Seçimi */}
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>Öğrenilen Dil (Çeviri & AI Dili)</Text>
        <Text style={[styles.cardDesc, { color: colors.textSub }]}>
          Uygulama arayüzü Türkçe kalır; yapay zeka örnek cümleleri, okuyucu çevirisi ve hızlı sözlük seçtiğiniz dile göre çalışır.
        </Text>
        <View style={styles.providerRow}>
          {LEARNING_LANGUAGES.map((lang) => (
            <TouchableOpacity
              key={lang.code}
              style={[
                styles.providerChip,
                { backgroundColor: colors.cardAlt, borderColor: colors.border },
                language.code === lang.code && styles.providerChipActive,
              ]}
              onPress={() => setLanguageCode(lang.code)}
            >
              <Text
                style={[
                  styles.providerChipText,
                  { color: colors.textSub },
                  language.code === lang.code && styles.providerChipTextActive,
                ]}
              >
                {lang.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Excel İşlemleri */}
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>Excel İçe / Dışa Aktarma</Text>
        <Text style={[styles.cardDesc, { color: colors.textSub }]}>
          Kelime listenizi Excel dosyası olarak indirebilir veya kendi hazırladığınız Excel dosyasını yükleyebilirsiniz.
          {'\n'}
          <Text style={{ fontWeight: '700', color: isDark ? '#fca5a5' : '#c0392b' }}>
            DİKKAT: Excel yükleme işlemi mevcut tüm kelimelerin üzerine yazar.
          </Text>
        </Text>
        <View style={styles.btnRow}>
          <TouchableOpacity
            style={[styles.saveBtn, { backgroundColor: '#2563eb' }]}
            onPress={handleExcelExport}
            disabled={excelLoading}
          >
            {excelLoading ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Ionicons name="cloud-download-outline" size={18} color="#fff" />
            )}
            <Text style={styles.saveBtnText}>Kelimeleri İndir</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.saveBtn, { backgroundColor: '#dc2626' }]}
            onPress={handleExcelImport}
            disabled={excelLoading}
          >
            <Ionicons name="cloud-upload-outline" size={18} color="#fff" />
            <Text style={styles.saveBtnText}>Excel Yükle</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* İstatistik Kartı */}
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>Öğrenme İstatistikleri</Text>
        <View style={styles.statsGrid}>
          <View style={[styles.statBox, { backgroundColor: colors.cardAlt, borderWidth: 1, borderColor: colors.border }]}>
            <Text style={[styles.statVal, { color: colors.text }]}>{stats.total}</Text>
            <Text style={[styles.statLbl, { color: colors.textMuted }]}>Toplam Kelime</Text>
          </View>
          <View style={[styles.statBox, { backgroundColor: isDark ? '#052e16' : '#dcfce7' }]}>
            <Text style={[styles.statVal, { color: isDark ? '#4ade80' : '#15803d' }]}>{stats.mastered}</Text>
            <Text style={[styles.statLbl, { color: isDark ? '#86efac' : '#166534' }]}>Öğrenilen</Text>
          </View>
          <View style={[styles.statBox, { backgroundColor: isDark ? '#451a03' : '#fef3c7' }]}>
            <Text style={[styles.statVal, { color: isDark ? '#fcd34d' : '#b45309' }]}>{stats.learning}</Text>
            <Text style={[styles.statLbl, { color: isDark ? '#fde68a' : '#92400e' }]}>Öğreniliyor</Text>
          </View>
          <View style={[styles.statBox, { backgroundColor: isDark ? '#1e3a8a' : '#dbeafe' }]}>
            <Text style={[styles.statVal, { color: isDark ? '#93c5fd' : '#1d4ed8' }]}>%{stats.accuracy}</Text>
            <Text style={[styles.statLbl, { color: isDark ? '#bfdbfe' : '#1e40af' }]}>Başarı Oranı</Text>
          </View>
        </View>
        <TouchableOpacity
          style={[styles.resetBtn, isDark && { backgroundColor: '#450a0a', borderColor: '#991b1b' }]}
          onPress={handleResetProgress}
        >
          <Ionicons name="refresh-outline" size={16} color={isDark ? '#fca5a5' : '#dc2626'} />
          <Text style={[styles.resetText, isDark && { color: '#fca5a5' }]}>Çalışma İlerlemesini Sıfırla</Text>
        </TouchableOpacity>
      </View>

      {/* Test Geçmişi Kartı */}
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.historyHeaderRow}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>Test Geçmişi</Text>
          {testSessions.length > 0 && (
            <TouchableOpacity
              style={[styles.historyClearBtn, isDark && { backgroundColor: '#450a0a', borderColor: '#991b1b' }]}
              onPress={handleClearTestHistory}
            >
              <Ionicons name="trash-outline" size={14} color={isDark ? '#fca5a5' : '#dc2626'} />
              <Text style={[styles.historyClearText, isDark && { color: '#fca5a5' }]}>Sıfırla</Text>
            </TouchableOpacity>
          )}
        </View>
        {testSessions.length === 0 ? (
          <Text style={[styles.cardDesc, { color: colors.textMuted }]}>Henüz tamamlanmış bir test kaydı yok.</Text>
        ) : (
          <View style={styles.historyList}>
            {testSessions.map((s, idx) => {
              const pct = s.toplamSoru > 0 ? Math.round((s.dogruSayisi / s.toplamSoru) * 100) : 0;
              return (
                <View
                  key={s.id ?? idx}
                  style={[styles.historyItem, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                >
                  <View style={styles.historyLeft}>
                    <Text style={[styles.historyDate, { color: colors.text }]}>{formatSessionDate(s.tarih)}</Text>
                    <Text style={[styles.historyDir, { color: colors.textMuted }]}>
                      {s.yon === 'en-tr' ? `${language.name} → Türkçe` : `Türkçe → ${language.name}`} • {s.toplamSoru} soru
                    </Text>
                  </View>
                  <View style={styles.historyBadges}>
                    <Text style={[styles.historyOk, isDark && { backgroundColor: '#052e16', color: '#4ade80' }]}>D:{s.dogruSayisi}</Text>
                    <Text style={[styles.historyErr, isDark && { backgroundColor: '#450a0a', color: '#fca5a5' }]}>Y:{s.yanlisSayisi}</Text>
                    <Text style={[styles.historyPct, isDark && { backgroundColor: '#1e3a8a', color: '#93c5fd' }]}>%{pct}</Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* Online Örnek Cümle API Ayarları */}
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>Online Örnek Cümle & AI API Ayarları</Text>
        <Text style={[styles.cardDesc, { color: colors.textSub }]}>
          Varsayılan olarak ücretsiz online sözlük + çeviri servisi anahtarsız çalışır. İsterseniz kendi Google Gemini veya OpenAI API anahtarınızı girerek yapay zeka destekli cümleler ve ezber ipuçları alabilirsiniz.
        </Text>

        <Text style={[styles.label, { color: colors.textSub }]}>Sağlayıcı Seçimi</Text>
        <View style={styles.providerRow}>
          {(
            [
              { key: 'free', label: 'Ücretsiz Sözlük' },
              { key: 'gemini', label: 'Google Gemini' },
              { key: 'openai', label: 'OpenAI' },
            ] as { key: AiProviderType; label: string }[]
          ).map((p) => (
            <TouchableOpacity
              key={p.key}
              style={[
                styles.providerChip,
                { backgroundColor: colors.cardAlt, borderColor: colors.border },
                provider === p.key && styles.providerChipActive,
              ]}
              onPress={() => handleProviderChange(p.key)}
            >
              <Text
                style={[
                  styles.providerChipText,
                  { color: colors.textSub },
                  provider === p.key && styles.providerChipTextActive,
                ]}
              >
                {p.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {provider !== 'free' && (
          <>
            <Text style={[styles.label, { color: colors.textSub }]}>
              {provider === 'gemini' ? 'Google Gemini API Anahtarı' : 'OpenAI API Anahtarı'}
            </Text>
            <View style={[styles.keyInputRow, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
              <TextInput
                style={[styles.keyInput, { color: colors.text }]}
                placeholder={provider === 'gemini' ? 'AIza...' : 'sk-...'}
                placeholderTextColor={colors.textMuted}
                secureTextEntry={!showKey}
                autoCapitalize="none"
                value={apiKey}
                onChangeText={setApiKey}
              />
              <TouchableOpacity style={styles.eyeBtn} onPress={() => setShowKey((v) => !v)}>
                <Ionicons name={showKey ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textSub} />
              </TouchableOpacity>
            </View>

            <View style={styles.modelHeaderRow}>
              <Text style={[styles.label, { color: colors.textSub }]}>Aktif Model Seçimi</Text>
              <TouchableOpacity
                style={[styles.fetchModelsBtn, isDark && { backgroundColor: '#1e3a8a', borderColor: '#3b82f6' }]}
                onPress={() => loadModels(provider, apiKey, selectedModel)}
                disabled={loadingModels}
              >
                {loadingModels ? (
                  <ActivityIndicator size="small" color={isDark ? '#93c5fd' : '#1d4ed8'} />
                ) : (
                  <Ionicons name="refresh-outline" size={15} color={isDark ? '#93c5fd' : '#1d4ed8'} />
                )}
                <Text style={[styles.fetchModelsBtnText, isDark && { color: '#93c5fd' }]}>
                  {loadingModels ? 'Listeleniyor...' : 'Modelleri Listele'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={[styles.selectedModelBadge, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}>
              <Ionicons name="hardware-chip-outline" size={16} color={isDark ? '#60a5fa' : '#1d4ed8'} />
              <Text style={[styles.selectedModelText, { color: colors.text }]} numberOfLines={1}>
                Seçili: {selectedModel || getDefaultModelForProvider(provider)}
              </Text>
            </View>

            {!!modelsError && <Text style={[styles.modelErrorText, isDark && { color: '#fca5a5' }]}>{modelsError}</Text>}

            {availableModels.length > 0 && (
              <ScrollView
                style={[styles.modelListBox, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                nestedScrollEnabled
              >
                {availableModels.map((m) => {
                  const isActive = selectedModel === m.id;
                  return (
                    <TouchableOpacity
                      key={m.id}
                      style={[
                        styles.modelItem,
                        { borderBottomColor: colors.border },
                        isActive && (isDark ? { backgroundColor: '#1e3a8a' } : styles.modelItemActive),
                      ]}
                      onPress={() => setSelectedModel(m.id)}
                    >
                      <View style={styles.modelItemInfo}>
                        <Text
                          style={[
                            styles.modelItemTitle,
                            { color: colors.text },
                            isActive && (isDark ? { color: '#93c5fd', fontWeight: '700' } : styles.modelItemTitleActive),
                          ]}
                          numberOfLines={1}
                        >
                          {m.displayName}
                        </Text>
                        {m.displayName !== m.id && (
                          <Text style={[styles.modelItemId, { color: colors.textMuted }]} numberOfLines={1}>
                            {m.id}
                          </Text>
                        )}
                      </View>
                      <Ionicons
                        name={isActive ? 'checkmark-circle' : 'ellipse-outline'}
                        size={20}
                        color={isActive ? (isDark ? '#60a5fa' : '#2563eb') : colors.textMuted}
                      />
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </>
        )}

        <Text style={[styles.label, { color: colors.textSub }]}>Okuyucu Çeviri Servisi</Text>
        <View style={styles.providerRow}>
          {(
            [
              { key: 'google', label: 'Ücretsiz Google Çeviri' },
              { key: 'ai', label: 'Yapay Zeka API (Yukarıdaki)' },
            ] as { key: ReaderTranslateMode; label: string }[]
          ).map((m) => (
            <TouchableOpacity
              key={m.key}
              style={[
                styles.providerChip,
                { backgroundColor: colors.cardAlt, borderColor: colors.border },
                readerTranslateMode === m.key && styles.providerChipActive,
              ]}
              onPress={async () => {
                setReaderTranslateMode(m.key);
                await saveReaderTranslateMode(m.key);
              }}
            >
              <Text
                style={[
                  styles.providerChipText,
                  { color: colors.textSub },
                  readerTranslateMode === m.key && styles.providerChipTextActive,
                ]}
              >
                {m.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={[styles.label, { color: colors.textSub }]}>Okuyucu Görünüm Modu</Text>
        <View style={styles.providerRow}>
          {(
            [
              { key: 'paged', label: 'Sayfa Sayfa' },
              { key: 'scroll', label: 'Sürekli Kaydırma' },
            ] as { key: ReaderViewMode; label: string }[]
          ).map((v) => (
            <TouchableOpacity
              key={v.key}
              style={[
                styles.providerChip,
                { backgroundColor: colors.cardAlt, borderColor: colors.border },
                readerViewMode === v.key && styles.providerChipActive,
              ]}
              onPress={async () => {
                setReaderViewMode(v.key);
                await saveReaderViewMode(v.key);
              }}
            >
              <Text
                style={[
                  styles.providerChipText,
                  { color: colors.textSub },
                  readerViewMode === v.key && styles.providerChipTextActive,
                ]}
              >
                {v.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.btnRow}>
          <TouchableOpacity style={styles.saveBtn} onPress={handleSave} disabled={saving}>
            <Ionicons name="save-outline" size={18} color="#fff" />
            <Text style={styles.saveBtnText}>{saving ? 'Kaydediliyor...' : 'Ayarları Kaydet'}</Text>
          </TouchableOpacity>
          {!!apiKey && (
            <TouchableOpacity style={styles.clearBtn} onPress={handleClearKey}>
              <Text style={styles.clearBtnText}>Anahtarı Sil</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Geliştirici Bilgisi */}
      <View style={[styles.devCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.devLeft}>
          <View style={styles.devBadge}>
            <Ionicons name="code-slash" size={18} color="#1e3a8a" />
          </View>
          <View>
            <Text style={[styles.devTitle, { color: colors.text }]}>EnglishWork</Text>
            <Text style={[styles.devSubtitle, { color: colors.textMuted }]}>Geliştirici İletişim</Text>
          </View>
        </View>
        <TouchableOpacity
          style={styles.devMailBtn}
          onPress={() => Linking.openURL('mailto:gundoner@yahoo.com')}
        >
          <Ionicons name="mail-outline" size={15} color="#1d4ed8" />
          <Text style={styles.devMailText}>gundoner@yahoo.com</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { padding: 16, gap: 16, maxWidth: 680, width: '100%', alignSelf: 'center' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 18,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
    gap: 12,
  },
  cardTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  cardDesc: { fontSize: 13, color: '#475569', lineHeight: 19 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statBox: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
  },
  statVal: { fontSize: 22, fontWeight: '800', color: '#0f172a' },
  statLbl: { fontSize: 12, fontWeight: '600', color: '#475569', marginTop: 2 },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  resetText: { color: '#dc2626', fontWeight: '700', fontSize: 13 },
  label: { fontSize: 13, fontWeight: '700', color: '#334155' },
  providerRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  providerChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  providerChipActive: { backgroundColor: '#2563eb', borderColor: '#2563eb' },
  providerChipText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  providerChipTextActive: { color: '#fff', fontWeight: '700' },
  keyInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    backgroundColor: '#f8fafc',
    paddingHorizontal: 12,
  },
  keyInput: { flex: 1, paddingVertical: 11, fontSize: 14, color: '#0f172a' },
  eyeBtn: { padding: 6 },
  modelHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  fetchModelsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
  },
  fetchModelsBtnText: { fontSize: 12, fontWeight: '700', color: '#1d4ed8' },
  selectedModelBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  selectedModelText: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0f172a' },
  modelErrorText: { fontSize: 12, color: '#dc2626', fontWeight: '600' },
  modelListBox: {
    maxHeight: 220,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    backgroundColor: '#f8fafc',
  },
  modelItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    gap: 10,
  },
  modelItemActive: { backgroundColor: '#eff6ff' },
  modelItemInfo: { flex: 1 },
  modelItemTitle: { fontSize: 13, fontWeight: '600', color: '#1e293b' },
  modelItemTitleActive: { color: '#1d4ed8', fontWeight: '700' },
  modelItemId: { fontSize: 11, color: '#64748b', marginTop: 1 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  saveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 12,
  },
  saveBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  clearBtn: {
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#fecaca',
    backgroundColor: '#fef2f2',
  },
  clearBtnText: { color: '#dc2626', fontWeight: '700', fontSize: 13 },
  devCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  devLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  devBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  devTitle: { fontSize: 14, fontWeight: '800', color: '#0f172a' },
  devSubtitle: { fontSize: 11, color: '#64748b', fontWeight: '600' },
  devMailBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  devMailText: { fontSize: 13, fontWeight: '700', color: '#1d4ed8' },
  historyHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  historyClearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  historyClearText: { fontSize: 12, fontWeight: '700', color: '#dc2626' },
  historyList: { gap: 8 },
  historyItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  historyLeft: { flex: 1 },
  historyDate: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  historyDir: { fontSize: 11, color: '#64748b', marginTop: 2 },
  historyBadges: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  historyOk: {
    fontSize: 12,
    fontWeight: '800',
    color: '#15803d',
    backgroundColor: '#dcfce7',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  historyErr: {
    fontSize: 12,
    fontWeight: '800',
    color: '#dc2626',
    backgroundColor: '#fee2e2',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  historyPct: {
    fontSize: 12,
    fontWeight: '800',
    color: '#1d4ed8',
    backgroundColor: '#dbeafe',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
});

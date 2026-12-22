import React, { useState, useCallback } from 'react';
import { View, Text, FlatList, StyleSheet, Alert, Modal, ScrollView, TouchableOpacity, Platform } from 'react-native';
import { useEffect } from 'react';
import Checkbox from 'expo-checkbox';
import { useFocusEffect } from 'expo-router';
import { getWords, insertWord, updateWord, deleteWord, toggleListemdeMi, setWordMasteryLevel, setWordsMasteryLevel } from '@/database/db';
import { WordType } from '@/types';
import CustomButton from '@/components/CustomButton';
import CustomTextInput from '@/components/CustomTextInput';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/contexts/ThemeContext';
import { useAppLanguage } from '@/contexts/LanguageContext';

export default function KelimeEkleScreen() {
    const { colors, isDark } = useAppTheme();
    const { language } = useAppLanguage();
    const [words, setWords] = useState<WordType[]>([]);
    const [filteredWords, setFilteredWords] = useState<WordType[]>([]);
    const [searchText, setSearchText] = useState('');
    const [orderBy, setOrderBy] = useState<'sirayla' | 'alfabetik'>('sirayla');
    const [masteryFilter, setMasteryFilter] = useState<'tumu' | 'listemdekiler' | 'ogrenilmemis' | 'ogrenilen'>('tumu');
    const [bulkMode, setBulkMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<number[]>([]);
    // Modal görünürlük state'i
    const [modalVisible, setModalVisible] = useState(false);
    // Düzenleme mi yoksa Ekleme mi yapıyoruz (id varsa düzenleme)
    const [editingWord, setEditingWord] = useState<WordType | null>(null);

    // Form elemanları
    const [ingilizceKelime, setIngilizceKelime] = useState('');
    const [ingilizceOrnekCumle, setIngilizceOrnekCumle] = useState('');
    const [turkceKarsiligi, setTurkceKarsiligi] = useState('');
    const [ornekCumleTurkcesi, setOrnekCumleTurkcesi] = useState('');

    const applyFilters = useCallback((list: WordType[], searchVal: string, mFilter: 'tumu' | 'listemdekiler' | 'ogrenilmemis' | 'ogrenilen') => {
        let next = list;
        if (mFilter === 'listemdekiler') {
            next = next.filter(w => w.listemdeMi);
        } else if (mFilter === 'ogrenilmemis') {
            next = next.filter(w => (w.ustalikSeviyesi ?? 0) < 3);
        } else if (mFilter === 'ogrenilen') {
            next = next.filter(w => (w.ustalikSeviyesi ?? 0) >= 3);
        }
        const q = searchVal.trim().toLowerCase();
        if (q !== '') {
            next = next.filter(w =>
                w.ingilizceKelime.toLowerCase().includes(q) ||
                w.turkceKarsiligi.toLowerCase().includes(q)
            );
        }
        setFilteredWords(next);
    }, []);

    // Veritabanından kelimeleri çek (Normal sırayla)
    const fetchWords = async () => {
        const data = await getWords(orderBy);
        setWords(data);
        applyFilters(data, searchText, masteryFilter);
    };

    // Web için scrollbar'ı kalınlaştıran CSS ekle
    useEffect(() => {
        if (Platform.OS === 'web') {
            const style = document.createElement('style');
            style.innerHTML = `
                ::-webkit-scrollbar {
                    width: 28px !important;
                    background: #e0e0e0;
                }
                ::-webkit-scrollbar-thumb {
                    background: #b0b0b0;
                    border-radius: 10px;
                    min-height: 40px;
                }
                ::-webkit-scrollbar-thumb:hover {
                    background: #888;
                }
            `;
            document.head.appendChild(style);
            return () => { document.head.removeChild(style); };
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            fetchWords();
        }, [orderBy])
    );

    // Sayfa başındaki "Yeni Kelime Ekle"ye basıldığında Formu temizler
    const handleOpenAddModal = () => {
        setEditingWord(null);
        setIngilizceKelime('');
        setIngilizceOrnekCumle('');
        setTurkceKarsiligi('');
        setOrnekCumleTurkcesi('');
        setModalVisible(true);
    };

    // Listedeki "Düzenle"ye basıldığında o kelimenin verilerini Form'a doldurur
    const handleOpenEditModal = (word: WordType) => {
        setEditingWord(word);
        setIngilizceKelime(word.ingilizceKelime);
        setIngilizceOrnekCumle(word.ingilizceOrnekCumle);
        setTurkceKarsiligi(word.turkceKarsiligi);
        setOrnekCumleTurkcesi(word.ornekCumleTurkcesi);
        setModalVisible(true);
    };

    // Sil butonuna basınca silmeden önce kullanıcıdan emin misin diye onay alır (Alert.alert)
    const handleDeleteWord = (id: number | undefined) => {
        if (!id) return;
        Alert.alert("Emin Misiniz?", "Bu kelimeyi silmek istediğinize emin misiniz?", [
            { text: "Vazgeç", style: "cancel" },
            {
                text: "Sil",
                style: "destructive",
                onPress: async () => {
                    await deleteWord(id);
                    fetchWords(); // Sildikten sonra listeyi yenile
                }
            }
        ]);
    };

    // Modal içindeki "Kaydet" butonu
    const handleSaveWord = async () => {
        if (!ingilizceKelime || !turkceKarsiligi) {
            Alert.alert("Hata", "Lütfen en azından kelime ve karşılığını doldurunuz.");
            return;
        }

        const newWord: WordType = {
            ingilizceKelime,
            ingilizceOrnekCumle,
            turkceKarsiligi,
            ornekCumleTurkcesi,
            eklenmeTarihi: new Date().toISOString(),
            listemdeMi: editingWord ? editingWord.listemdeMi : false // düzenleniyorsa eski durumu koru
        };

        if (editingWord && editingWord.id) {
            // Güncelleme Modu
            await updateWord(editingWord.id, newWord);
        } else {
            // Yeni Ekleme Modu
            await insertWord(newWord);
        }

        setModalVisible(false); // Modal'ı kapat
        fetchWords(); // Ekranda listeyi yenile
    };

    // FlatList satır tasarımı (Her bir kelime kutusu)
    const handleRemoveFromListem = async (id: number | undefined) => {
        if (!id) return;
        await toggleListemdeMi(id, false);
        fetchWords();
    };

    const handleToggleListemdeMi = async (id: number | undefined, value: boolean) => {
        if (!id) return;
        await toggleListemdeMi(id, value);
        const nextWords = words.map(w => w.id === id ? { ...w, listemdeMi: value } : w);
        setWords(nextWords);
        applyFilters(nextWords, searchText, masteryFilter);
    };

    const handleToggleMastery = async (item: WordType) => {
        if (!item.id) return;
        const isLearned = (item.ustalikSeviyesi ?? 0) >= 3;
        const nextLevel = isLearned ? 0 : 3;
        await setWordMasteryLevel(item.id, nextLevel);
        const nextWords = words.map(w => w.id === item.id ? { ...w, ustalikSeviyesi: nextLevel } : w);
        setWords(nextWords);
        applyFilters(nextWords, searchText, masteryFilter);
    };

    const getMasteryMeta = (lvl?: number) => {
        const v = lvl ?? 0;
        if (v >= 3) {
            return isDark
                ? { label: 'Öğrenildi', bg: '#052e16', color: '#4ade80', border: '#166534' }
                : { label: 'Öğrenildi', bg: '#dcfce7', color: '#15803d', border: '#86efac' };
        }
        if (v > 0) {
            return isDark
                ? { label: 'Öğreniliyor', bg: '#451a03', color: '#fcd34d', border: '#b45309' }
                : { label: 'Öğreniliyor', bg: '#fef3c7', color: '#b45309', border: '#fcd34d' };
        }
        return isDark
            ? { label: 'Öğrenilmedi', bg: '#1e293b', color: '#cbd5e1', border: '#475569' }
            : { label: 'Öğrenilmedi', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' };
    };

    const toggleSelectWord = (id?: number) => {
        if (!id) return;
        setSelectedIds((prev) =>
            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
        );
    };

    const handleSelectAllFiltered = () => {
        const ids = filteredWords.map((w) => w.id).filter((id): id is number => typeof id === 'number');
        if (selectedIds.length === ids.length && ids.length > 0) {
            setSelectedIds([]);
        } else {
            setSelectedIds(ids);
        }
    };

    const handleBulkMarkUnlearned = async () => {
        if (selectedIds.length === 0) return;
        await setWordsMasteryLevel(selectedIds, 0);
        const nextWords = words.map((w) =>
            w.id && selectedIds.includes(w.id) ? { ...w, ustalikSeviyesi: 0 } : w
        );
        setWords(nextWords);
        applyFilters(nextWords, searchText, masteryFilter);
        setSelectedIds([]);
        setBulkMode(false);
        Alert.alert('Güncellendi', `${selectedIds.length} kelime öğrenilmemiş olarak işaretlendi.`);
    };

    const renderItem = ({ item }: { item: WordType }) => {
        const meta = getMasteryMeta(item.ustalikSeviyesi);
        const isSelected = item.id ? selectedIds.includes(item.id) : false;
        return (
            <TouchableOpacity
                activeOpacity={bulkMode ? 0.7 : 1}
                onPress={() => {
                    if (bulkMode) toggleSelectWord(item.id);
                }}
                style={[
                    styles.listItem,
                    { backgroundColor: colors.card },
                    bulkMode && isSelected && { borderWidth: 1.5, borderColor: '#2563eb' },
                ]}
            >
                {bulkMode ? (
                    <Checkbox
                        value={isSelected}
                        onValueChange={() => toggleSelectWord(item.id)}
                        color={isSelected ? '#2563eb' : undefined}
                        style={{ marginRight: 10 }}
                    />
                ) : (
                    <Text style={[styles.wordId, isDark && { color: '#c084fc' }]}>{item.id}</Text>
                )}
                <View style={styles.listTextContainer}>
                    <Text style={[styles.wordTitle, { color: colors.text }]}>{item.ingilizceKelime}</Text>
                    <Text style={[styles.wordSubtitle, { color: colors.textMuted }]}>{item.turkceKarsiligi}</Text>
                    <TouchableOpacity
                        style={[styles.masteryChip, { backgroundColor: meta.bg, borderColor: meta.border }]}
                        onPress={() => handleToggleMastery(item)}
                    >
                        <Ionicons
                            name={(item.ustalikSeviyesi ?? 0) >= 3 ? 'checkmark-circle' : 'ellipse-outline'}
                            size={13}
                            color={meta.color}
                        />
                        <Text style={[styles.masteryChipText, { color: meta.color }]}>
                            {meta.label}
                        </Text>
                    </TouchableOpacity>
                </View>
                {!bulkMode && (
                    <View style={styles.listButtonsContainer}>
                        <TouchableOpacity style={[styles.iconButton, { backgroundColor: '#f39c12' }]} onPress={() => handleOpenEditModal(item)}>
                            <Ionicons name="pencil" size={20} color="white" />
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.iconButton, { backgroundColor: '#e74c3c' }]} onPress={() => handleDeleteWord(item.id)}>
                            <Ionicons name="trash" size={20} color="white" />
                        </TouchableOpacity>
                        <Checkbox
                            value={item.listemdeMi}
                            onValueChange={val => handleToggleListemdeMi(item.id, val)}
                            color={item.listemdeMi ? '#27ae60' : undefined}
                            style={{ marginLeft: 8, marginRight: 2 }}
                        />
                    </View>
                )}
            </TouchableOpacity>
        );
    };

    return (
        <View style={[styles.container, { backgroundColor: colors.bg }]}>
            {/* Üst Kısım: Sıralama, Arama ve Yeni Kelime Ekle Butonları */}
            <View style={[styles.header, { backgroundColor: colors.card }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                    <CustomButton
                        title={orderBy === 'sirayla' ? 'Veritabanı Sırası' : 'Alfabetik'}
                        variant="primary"
                        onPress={() => {
                            setOrderBy(orderBy === 'sirayla' ? 'alfabetik' : 'sirayla');
                        }}
                        style={{ marginRight: 8 }}
                    />
                    <CustomTextInput
                        label="Ara"
                        value={searchText}
                        onChangeText={text => {
                            setSearchText(text);
                            applyFilters(words, text, masteryFilter);
                        }}
                        placeholder="Kelime ara..."
                        style={{ flex: 1 }}
                    />
                </View>
                <View style={styles.filterRow}>
                    {(
                        [
                            { key: 'tumu', label: 'Tümü' },
                            { key: 'listemdekiler', label: 'Listemdekiler' },
                            { key: 'ogrenilmemis', label: 'Öğrenilmemiş' },
                            { key: 'ogrenilen', label: 'Öğrenildi' },
                        ] as { key: 'tumu' | 'listemdekiler' | 'ogrenilmemis' | 'ogrenilen'; label: string }[]
                    ).map((f) => (
                        <TouchableOpacity
                            key={f.key}
                            style={[
                                styles.filterChip,
                                { backgroundColor: colors.cardAlt, borderColor: colors.border },
                                masteryFilter === f.key && styles.filterChipActive,
                            ]}
                            onPress={() => {
                                setMasteryFilter(f.key);
                                applyFilters(words, searchText, f.key);
                            }}
                        >
                            <Text
                                style={[
                                    styles.filterChipText,
                                    { color: colors.textSub },
                                    masteryFilter === f.key && styles.filterChipTextActive,
                                ]}
                            >
                                {f.label}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                        <CustomButton title="Yeni Kelime Ekle" variant="success" onPress={handleOpenAddModal} />
                    </View>
                    <TouchableOpacity
                        style={[
                            styles.bulkToggleBtn,
                            { backgroundColor: colors.cardAlt, borderColor: colors.border },
                            bulkMode && { backgroundColor: '#2563eb', borderColor: '#2563eb' },
                        ]}
                        onPress={() => {
                            setBulkMode((v) => !v);
                            setSelectedIds([]);
                        }}
                    >
                        <Ionicons
                            name={bulkMode ? 'close-circle-outline' : 'checkbox-outline'}
                            size={18}
                            color={bulkMode ? '#fff' : colors.textSub}
                        />
                        <Text style={[styles.bulkToggleText, { color: bulkMode ? '#fff' : colors.textSub }]}>
                            {bulkMode ? 'İptal' : 'Toplu Seç'}
                        </Text>
                    </TouchableOpacity>
                </View>
                {bulkMode && (
                    <View style={[styles.bulkActionBar, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}>
                        <TouchableOpacity onPress={handleSelectAllFiltered}>
                            <Text style={[styles.bulkSelectAllText, { color: isDark ? '#60a5fa' : '#2563eb' }]}>
                                {selectedIds.length === filteredWords.length && filteredWords.length > 0
                                    ? 'Seçimi Temizle'
                                    : 'Tümünü Seç'}
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[
                                styles.bulkApplyBtn,
                                selectedIds.length === 0 && { opacity: 0.45 },
                            ]}
                            disabled={selectedIds.length === 0}
                            onPress={handleBulkMarkUnlearned}
                        >
                            <Text style={styles.bulkApplyText}>
                                Seçili Olanları Öğrenilmemiş Yap ({selectedIds.length})
                            </Text>
                        </TouchableOpacity>
                    </View>
                )}
            </View>

            {/* Ana Liste */}
            <FlatList
                data={filteredWords}
                keyExtractor={(item, index) => item.id ? item.id.toString() : index.toString()}
                renderItem={renderItem}
                contentContainerStyle={{ padding: 16 }}
                ListEmptyComponent={<Text style={{ textAlign: 'center', marginTop: 20, color: colors.textMuted }}>Henüz eklenmiş kelime yok.</Text>}
                showsVerticalScrollIndicator={true}
                style={Platform.OS === 'web' ? ({ scrollbarWidth: 'thick' } as any) : undefined}
            />

            {/* Kayıt / Düzenleme Ekranı (Modal) */}
            <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setModalVisible(false)}>
                <View style={[styles.modalContainer, { backgroundColor: colors.bg }]}>
                    <Text style={[styles.modalTitle, { backgroundColor: colors.card, color: colors.text, borderColor: colors.border }]}>
                        {editingWord ? 'Kelime Düzenle' : 'Yeni Kelime Ekle'}
                    </Text>

                    <ScrollView contentContainerStyle={styles.modalScroll}>
                        <CustomTextInput
                            label={`${language.name} Kelime *`}
                            value={ingilizceKelime}
                            onChangeText={setIngilizceKelime}
                            placeholder="Örn: Apple / Hola"
                        />
                        <CustomTextInput
                            label={`${language.name} Örnek Cümle`}
                            value={ingilizceOrnekCumle}
                            onChangeText={setIngilizceOrnekCumle}
                            placeholder="Örnek cümle..."
                            multiline
                        />
                        <CustomTextInput
                            label="Türkçe Karşılığı *"
                            value={turkceKarsiligi}
                            onChangeText={setTurkceKarsiligi}
                            placeholder="Elma"
                        />
                        <CustomTextInput
                            label="Örnek Cümle Türkçesi"
                            value={ornekCumleTurkcesi}
                            onChangeText={setOrnekCumleTurkcesi}
                            placeholder="Bir elma yerim."
                            multiline
                        />

                        <View style={{ height: 20 }} />
                        <CustomButton title="Kaydet" variant="primary" onPress={handleSaveWord} />
                        <CustomButton title="İptal" variant="secondary" onPress={() => setModalVisible(false)} />
                    </ScrollView>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#ecf0f1',
    },
    header: {
        padding: 16,
        backgroundColor: '#fff',
        elevation: 4,
    },
    listItem: {
        flexDirection: 'row',
        backgroundColor: '#fff',
        padding: 15,
        borderRadius: 8,
        marginBottom: 10,
        elevation: 2,
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    wordId: {
        width: 32,
        fontWeight: 'bold',
        color: '#8e44ad',
        fontSize: 16,
        textAlign: 'center',
        marginRight: 8,
    },
    listTextContainer: {
        flex: 1,
    },
    wordTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#2c3e50',
    },
    wordSubtitle: {
        fontSize: 15,
        color: '#7f8c8d',
        marginTop: 4,
    },
    listButtonsContainer: {
        flexDirection: 'row',
        gap: 10,
        alignItems: 'center',
    },
    iconButton: {
        padding: 10,
        borderRadius: 5,
    },
    // Modal Stilleri
    modalContainer: {
        flex: 1,
        backgroundColor: '#ecf0f1',
    },
    modalTitle: {
        fontSize: 22,
        fontWeight: 'bold',
        textAlign: 'center',
        padding: 20,
        backgroundColor: '#fff',
        color: '#2c3e50',
        borderBottomWidth: 1,
        borderColor: '#bdc3c7',
    },
    modalScroll: {
        padding: 20,
        paddingBottom: 50,
    },
    filterRow: {
        flexDirection: 'row',
        gap: 8,
        marginBottom: 10,
        flexWrap: 'wrap',
    },
    filterChip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 99,
        borderWidth: 1,
        borderColor: '#cbd5e1',
        backgroundColor: '#f8fafc',
    },
    filterChipActive: {
        backgroundColor: '#2563eb',
        borderColor: '#2563eb',
    },
    filterChipText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#475569',
    },
    filterChipTextActive: {
        color: '#fff',
        fontWeight: '700',
    },
    masteryChip: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 4,
        marginTop: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 99,
        borderWidth: 1,
    },
    masteryChipText: {
        fontSize: 11,
        fontWeight: '700',
    },
    bulkToggleBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: 1,
        justifyContent: 'center',
    },
    bulkToggleText: {
        fontSize: 13,
        fontWeight: '700',
    },
    bulkActionBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
        borderWidth: 1,
        gap: 10,
    },
    bulkSelectAllText: {
        fontSize: 12,
        fontWeight: '700',
    },
    bulkApplyBtn: {
        backgroundColor: '#f59e0b',
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 8,
    },
    bulkApplyText: {
        color: '#fff',
        fontSize: 12,
        fontWeight: '800',
    },
});

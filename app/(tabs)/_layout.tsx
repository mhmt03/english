import { Tabs } from 'expo-router';
import React from 'react';
import { Ionicons } from '@expo/vector-icons';

import { HapticTab } from '@/components/haptic-tab';
import { useAppTheme } from '@/contexts/ThemeContext';
import { useAppLanguage } from '@/contexts/LanguageContext';

export default function TabLayout() {
  const { colors, isDark } = useAppTheme();
  const { language } = useAppLanguage();

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: isDark ? '#60a5fa' : '#2980b9', // Seçili sekmenin rengi
        tabBarInactiveTintColor: isDark ? '#94a3b8' : 'gray', // Seçili olmayan sekmeler
        headerShown: false,
        tabBarButton: HapticTab as any,
        tabBarStyle: {
          paddingBottom: 5,
          backgroundColor: colors.tabBg,
          borderTopColor: colors.tabBorder,
        }
      }}>

      {/* 1. Sekme: Dil - Tr (Ana Sayfa -> index) */}
      <Tabs.Screen
        name="index"
        options={{
          title: `${language.short}-Tr`,
          tabBarIcon: ({ color }) => <Ionicons name="language" size={24} color={color as any} />,
        }}
      />

      {/* 2. Sekme: Tr - Dil */}
      <Tabs.Screen
        name="tr-ing"
        options={{
          title: `Tr-${language.short}`,
          tabBarIcon: ({ color }) => <Ionicons name="swap-horizontal" size={24} color={color as any} />,
        }}
      />

      {/* 3. Sekme: Kelime Düzenleme / Ekleme Sayfası */}
      <Tabs.Screen
        name="kelime-ekle"
        options={{
          title: 'Kelimeler',
          tabBarIcon: ({ color }) => <Ionicons name="list" size={24} color={color as any} />,
        }}
      />

      {/* Excel sekmesi ana sekme çubuğundan kaldırıldı; Ayarlar içine taşındı */}
      <Tabs.Screen
        name="excel"
        options={{
          href: null,
        }}
      />

      {/* 5. Sekme: E-Kitap Okuyucu */}
      <Tabs.Screen
        name="okuyucu"
        options={{
          title: 'Okuyucu',
          tabBarIcon: ({ color }) => <Ionicons name="book-outline" size={24} color={color as any} />,
        }}
      />

      {/* 6. Sekme: Ayarlar & İstatistikler */}
      <Tabs.Screen
        name="ayarlar"
        options={{
          title: 'Ayarlar',
          tabBarIcon: ({ color }) => <Ionicons name="settings-outline" size={24} color={color as any} />,
        }}
      />

      {/* Explore sekmesi tamamen kaldırıldı */}
    </Tabs>
  );
}

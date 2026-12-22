import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';
import { useEffect } from 'react';
import { initDB } from '../database/db'; // Veritabanı fonksiyonlarını içe aktarıyoruz
import { AppThemeProvider, useAppTheme } from '@/contexts/ThemeContext';
import { AppLanguageProvider } from '@/contexts/LanguageContext';

export const unstable_settings = {
  anchor: '(tabs)',
};

function RootLayoutContent() {
  const { isDark } = useAppTheme();

  // Uygulama ilk açıldığında veritabanını oluşturur veya kontrol eder
  useEffect(() => {
    const setupDB = async () => {
      await initDB();
    };
    setupDB();
  }, []);

  return (
    <ThemeProvider value={isDark ? DarkTheme : DefaultTheme}>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
      </Stack>
      <StatusBar style={isDark ? 'light' : 'dark'} />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppThemeProvider>
        <AppLanguageProvider>
          <RootLayoutContent />
        </AppLanguageProvider>
      </AppThemeProvider>
    </SafeAreaProvider>
  );
}

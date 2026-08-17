import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  StyleSheet, Text, View, FlatList, Image, TouchableOpacity,
  ActivityIndicator, Alert, Platform, BackHandler, Switch, Animated, TextInput, Linking
} from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import appConfig from './app.json';

let FileSystem, WebView;
if (Platform.OS !== 'web') {
  FileSystem = require('expo-file-system/legacy');
  WebView = require('react-native-webview').WebView;
}

const Stack = createNativeStackNavigator();

const COLORS = {
  background: '#333544',
  header: '#252632',
  itemBg: '#3e4153',
  textMain: '#ffffff',
  textMuted: '#888888',
  accent: '#ffffff',
  switchOn: '#4fc3f7',
  link: '#4fc3f7'
};

const baseFont = Platform.OS === 'web' ? '"Trebuchet MS", sans-serif' : 'sans-serif';

const DEFAULT_SERVER = 'fcalc.fonerius.com';
const INDEX_TIMEOUT = 6000;
const FILE_TIMEOUT = 12000;

const APP_INFO = {
  name: appConfig.expo.name,
  version: appConfig.expo.version,
  author: (appConfig.expo.extra && appConfig.expo.extra.author) || 'Не указан',
  releasesUrl: (appConfig.expo.extra && appConfig.expo.extra.releasesUrl) || '',
  icon: require('./assets/icon.png')
};

let isAppStarted = false;

const parseRepo = (url) => {
  const match = /github\.com\/([^/\s]+)\/([^/\s?#]+)/i.exec(url || '');
  if (!match) return null;
  return { owner: match[1], repo: match[2].replace(/\.git$/i, '') };
};

const parseVersion = (value) => String(value || '')
  .trim()
  .replace(/^v/i, '')
  .split('.')
  .map(part => parseInt(part, 10) || 0);

const isNewer = (candidate, current) => {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const left = a[i] || 0;
    const right = b[i] || 0;
    if (left > right) return true;
    if (left < right) return false;
  }
  return false;
};

const checkLatestRelease = async () => {
  try {
    if (!hasNetwork()) return null;
    const repo = parseRepo(APP_INFO.releasesUrl);
    if (!repo) return null;

    const response = await timedFetch(
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`,
      INDEX_TIMEOUT
    );
    if (!response.ok) return null;

    const data = await response.json();
    const tag = String(data.tag_name || data.name || '').trim().replace(/^v/i, '');
    if (!tag) return null;

    return {
      version: tag,
      url: data.html_url || APP_INFO.releasesUrl,
      isNew: isNewer(tag, APP_INFO.version)
    };
  } catch (error) {
    return null;
  }
};

const normalizeUrl = (serverUrl) => {
  let cleanUrl = (serverUrl || DEFAULT_SERVER).trim().replace(/\/+$/, '');
  if (!cleanUrl.startsWith('http')) {
    cleanUrl = `https://${cleanUrl}`;
  }
  return cleanUrl;
};

const hasNetwork = () => {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  return true;
};

const timedFetch = async (url, timeout) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { 'Cache-Control': 'no-cache' }
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Превышено время ожидания');
    }
    throw new Error('Нет связи с сервером');
  } finally {
    clearTimeout(timer);
  }
};

const decodeEntities = (str) => str
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&nbsp;/g, ' ');

const readMeta = (html, name) => {
  const tag = html.match(new RegExp(`<meta[^>]*name=["']${name}["'][^>]*>`, 'i'));
  if (!tag) return '';
  const content = tag[0].match(/content=["']([^"']*)["']/i);
  return content ? decodeEntities(content[1]).trim() : '';
};

const readTitleTag = (html) => {
  const tag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return tag ? decodeEntities(tag[1]).trim() : '';
};

const resolveImage = (base, itemUrl, raw) => {
  if (!raw) return null;
  if (/^(https?:|data:)/i.test(raw)) return raw;
  if (raw.startsWith('/')) return `${base}${raw}`;
  const dir = itemUrl.replace(/[^/]*$/, '');
  return `${base}${dir}${raw}`;
};

const buildItem = (base, remoteItem, html, localUri) => ({
  id: remoteItem.id,
  hash: remoteItem.hash,
  url: remoteItem.url,
  title: readMeta(html, 'app-title') || readTitleTag(html) || 'Без названия',
  description: readMeta(html, 'app-description') || 'Нет описания',
  image: resolveImage(base, remoteItem.url, readMeta(html, 'app-image')),
  localUri
});

const syncApps = async (serverUrl, isManual = false) => {
  const localDataStr = await AsyncStorage.getItem('@fcalc_apps');
  const localList = localDataStr ? JSON.parse(localDataStr) : [];

  try {
    if (!hasNetwork()) {
      throw new Error('Нет подключения к интернету');
    }

    const base = normalizeUrl(serverUrl);
    const response = await timedFetch(`${base}/index.php`, INDEX_TIMEOUT);

    if (!response.ok) {
      throw new Error(`Код ${response.status}`);
    }

    const remoteList = await response.json();

    if (!Array.isArray(remoteList)) {
      throw new Error('Сервер вернул неверный формат');
    }

    const result = [];

    for (const remoteItem of remoteList) {
      const localItem = localList.find(i => i.id === remoteItem.id);
      const fileUri = Platform.OS === 'web'
        ? `${base}${remoteItem.url}`
        : `${FileSystem.documentDirectory}${remoteItem.id}.html`;

      let fileExists = true;
      if (Platform.OS !== 'web') {
        const info = await FileSystem.getInfoAsync(fileUri);
        fileExists = info.exists;
      }

      const isFresh = localItem
        && localItem.hash === remoteItem.hash
        && localItem.title
        && fileExists;

      if (isFresh) {
        result.push({ ...localItem, url: remoteItem.url, localUri: fileUri });
        continue;
      }

      try {
        const pageResponse = await timedFetch(`${base}${remoteItem.url}`, FILE_TIMEOUT);
        if (!pageResponse.ok) {
          throw new Error(`Код ${pageResponse.status}`);
        }
        const html = await pageResponse.text();

        if (Platform.OS !== 'web') {
          await FileSystem.deleteAsync(fileUri, { idempotent: true });
          await FileSystem.writeAsStringAsync(fileUri, html);
        }

        result.push(buildItem(base, remoteItem, html, fileUri));
      } catch (error) {
        if (localItem && fileExists) {
          result.push({ ...localItem, localUri: fileUri });
        } else if (isManual) {
          throw error;
        }
      }
    }

    if (Platform.OS !== 'web') {
      for (const oldItem of localList) {
        const stillExists = remoteList.some(r => r.id === oldItem.id);
        if (!stillExists && oldItem.localUri) {
          try {
            await FileSystem.deleteAsync(oldItem.localUri, { idempotent: true });
          } catch (error) {
            continue;
          }
        }
      }
    }

    await AsyncStorage.setItem('@fcalc_apps', JSON.stringify(result));
    return result;
  } catch (error) {
    if (isManual) {
      throw error;
    }
    return localList;
  }
};

const FloatingInput = ({ label, value, onChangeText }) => {
  const [isFocused, setIsFocused] = useState(false);
  const animatedValue = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(animatedValue, {
      toValue: (isFocused || value !== '') ? 1 : 0,
      duration: 200,
      useNativeDriver: false,
    }).start();
  }, [isFocused, value]);

  const top = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [15, -10]
  });

  const fontSize = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [16, 12]
  });

  const color = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [COLORS.textMuted, COLORS.accent]
  });

  return (
    <View style={styles.floatingInputContainer}>
      <Animated.Text style={[styles.floatingLabel, { top, fontSize, color }]}>
        {label}
      </Animated.Text>
      <TextInput
        style={[styles.floatingInput, { borderColor: isFocused ? COLORS.accent : COLORS.textMuted }]}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        autoCapitalize="none"
      />
    </View>
  );
};

const LoadingDots = () => {
  const [dots, setDots] = useState('.');

  useEffect(() => {
    const timer = setInterval(() => {
      setDots(prev => (prev.length >= 3 ? '.' : `${prev}.`));
    }, 350);
    return () => clearInterval(timer);
  }, []);

  return <Text style={[styles.updateBtnText, styles.updateBtnDots]}>{dots}</Text>;
};

const globalHeaderOptions = {
  headerStyle: {
    backgroundColor: COLORS.header,
    elevation: 0,
    shadowOpacity: 0,
    borderBottomWidth: 0,
  },
  headerTintColor: COLORS.textMain,
  headerTitleStyle: {
    fontFamily: baseFont,
    fontWeight: '600',
  },
  headerTitleAlign: 'center',
};

function HomeScreen({ navigation }) {
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    const serverUrl = await AsyncStorage.getItem('@fcalc_server') || '';
    const autoUpdateStr = await AsyncStorage.getItem('@fcalc_autoupdate');
    const autoUpdate = autoUpdateStr !== 'false';

    if (!isAppStarted && autoUpdate) {
      isAppStarted = true;
      const data = await syncApps(serverUrl, false);
      setApps(data);
    } else {
      isAppStarted = true;
      const localDataStr = await AsyncStorage.getItem('@fcalc_apps');
      setApps(localDataStr ? JSON.parse(localDataStr) : []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => loadData());
    return unsubscribe;
  }, [navigation, loadData]);

  const handleExit = () => {
    if (Platform.OS === 'web') {
      if (window.confirm("Вы точно уверены?")) {
        window.close();
      }
    } else {
      Alert.alert(
        "Выход",
        "Вы точно уверены?",
        [
          { text: "Нет", style: "cancel" },
          { text: "Да", onPress: () => BackHandler.exitApp() }
        ]
      );
    }
  };

  useEffect(() => {
    navigation.setOptions({
      title: '',
      headerLeft: () => (
        <TouchableOpacity onPress={handleExit} style={styles.headerBtnLeft}>
          <Ionicons name="exit-outline" size={24} color={COLORS.accent} />
        </TouchableOpacity>
      ),
      headerRight: () => (
        <TouchableOpacity onPress={() => navigation.navigate('Settings')} style={styles.headerBtnRight}>
          <Ionicons name="settings-outline" size={24} color={COLORS.accent} />
        </TouchableOpacity>
      ),
    });
  }, [navigation]);

  const renderItem = ({ item }) => (
    <TouchableOpacity
      style={styles.itemContainer}
      onPress={() => navigation.navigate('WebApp', { uri: item.localUri, title: item.title })}
    >
      {item.image ? (
        <Image source={{ uri: item.image }} style={styles.itemImage} />
      ) : (
        <View style={[styles.itemImage, styles.itemImagePlaceholder]}>
          <Ionicons name="document-outline" size={26} color={COLORS.textMuted} />
        </View>
      )}
      <View style={styles.itemTextContainer}>
        <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
        <Text style={styles.itemDesc} numberOfLines={2}>{item.description}</Text>
      </View>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      {loading ? (
        <View style={styles.center}><ActivityIndicator size="large" color={COLORS.accent} /></View>
      ) : apps.length === 0 ? (
        <View style={styles.center}><Text style={styles.emptyText}>Список пуст</Text></View>
      ) : (
        <FlatList
          data={apps}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
        />
      )}
    </View>
  );
}

function WebAppScreen({ route, navigation }) {
  const { uri, title } = route.params;

  useEffect(() => {
    navigation.setOptions({
      title: title,
      headerTitleAlign: 'left',
      headerLeft: () => (
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerBtnLeft}>
          <Ionicons name="arrow-back" size={24} color={COLORS.accent} />
        </TouchableOpacity>
      )
    });
  }, [navigation, title]);

  if (Platform.OS === 'web') {
    return <iframe src={uri} style={{ width: '100%', height: '100%', border: 'none', backgroundColor: COLORS.background }} />;
  }

  return (
    <WebView
      source={{ uri: uri }}
      style={{ flex: 1, backgroundColor: COLORS.background }}
      originWhitelist={['*']}
      allowFileAccess={true}
      allowFileAccessFromFileURLs={true}
      mediaPlaybackRequiresUserAction={false}
      javaScriptEnabled={true}
      domStorageEnabled={true}
    />
  );
}

function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const [serverUrl, setServerUrl] = useState('');
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [release, setRelease] = useState(null);

  useEffect(() => {
    let active = true;
    checkLatestRelease().then(data => {
      if (active) setRelease(data);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const loadSettings = async () => {
      const savedUrl = await AsyncStorage.getItem('@fcalc_server');
      if (savedUrl) setServerUrl(savedUrl);
      const savedAuto = await AsyncStorage.getItem('@fcalc_autoupdate');
      if (savedAuto !== null) setAutoUpdate(savedAuto === 'true');
    };
    loadSettings();
  }, []);

  const handleManualUpdate = async () => {
    if (updating) return;
    setUpdating(true);
    try {
      await syncApps(serverUrl, true);
      if (Platform.OS === 'web') {
        window.alert("Успех! Список обновлен.");
      } else {
        Alert.alert("Успех", "Список успешно обновлен!");
      }
    } catch (error) {
      if (Platform.OS === 'web') {
        window.alert("Ошибка подключения: " + error.message);
      } else {
        Alert.alert("Ошибка", "Сбой подключения: " + error.message);
      }
    } finally {
      setUpdating(false);
    }
  };

  const handleOpenUrl = async (url) => {
    try {
      if (!url) return;
      await Linking.openURL(url);
    } catch (error) {
      if (Platform.OS === 'web') {
        window.alert('Не удалось открыть ссылку');
      } else {
        Alert.alert('Ошибка', 'Не удалось открыть ссылку');
      }
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.settingsBody}>
        <FloatingInput
          label="Адрес сервера"
          value={serverUrl}
          onChangeText={(val) => {
            let cleanVal = val.replace(/\s/g, '');
            setServerUrl(cleanVal);
            AsyncStorage.setItem('@fcalc_server', cleanVal);
          }}
        />
        <Text style={styles.hintText}>По умолчанию: {DEFAULT_SERVER}</Text>

        <View style={styles.switchContainer}>
          <Text style={styles.switchLabel}>Автообновление при старте</Text>
          <Switch
            value={autoUpdate}
            onValueChange={(val) => {
              setAutoUpdate(val);
              AsyncStorage.setItem('@fcalc_autoupdate', val ? 'true' : 'false');
            }}
            trackColor={{ false: COLORS.textMuted, true: COLORS.switchOn }}
            thumbColor={COLORS.accent}
          />
        </View>

        <TouchableOpacity style={styles.updateBtn} onPress={handleManualUpdate} disabled={updating}>
          {updating ? (
            <View style={styles.updateBtnRow}>
              <Text style={styles.updateBtnText}>Обновление</Text>
              <LoadingDots />
            </View>
          ) : (
            <Text style={styles.updateBtnText}>Обновить список сейчас</Text>
          )}
        </TouchableOpacity>
      </View>

      <View style={[styles.aboutBox, { paddingBottom: 20 + insets.bottom }]}>
        <View style={styles.aboutRow}>
          <Image source={APP_INFO.icon} style={styles.aboutIcon} />
          <View style={styles.aboutTextBox}>
            <Text style={styles.aboutName}>{APP_INFO.name}</Text>
            <Text style={styles.aboutLine}>
              Версия {APP_INFO.version}
              {release && release.isNew ? (
                <Text style={styles.aboutUpdate} onPress={() => handleOpenUrl(release.url)}>
                  {' '}(доступна {release.version})
                </Text>
              ) : null}
              {release && !release.isNew ? <Text>{' '}(последняя)</Text> : null}
            </Text>
            <Text style={styles.aboutLine}>Автор: {APP_INFO.author}</Text>
          </View>
        </View>

        {APP_INFO.releasesUrl ? (
          <TouchableOpacity style={styles.aboutLink} onPress={() => handleOpenUrl(APP_INFO.releasesUrl)}>
            <Ionicons name="download-outline" size={16} color={COLORS.textMuted} />
            <Text style={styles.aboutLinkText}>Скачать новую версию</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

export default function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="Home" screenOptions={globalHeaderOptions}>
        <Stack.Screen name="Home" component={HomeScreen} />
        <Stack.Screen name="WebApp" component={WebAppScreen} />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen}
          options={({ navigation }) => ({
            title: 'Настройки',
            headerTitleAlign: 'left',
            headerLeft: () => (
              <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerBtnLeft}>
                <Ionicons name="arrow-back" size={24} color={COLORS.accent} />
              </TouchableOpacity>
            )
          })}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { fontSize: 18, color: COLORS.textMuted, fontStyle: 'italic', fontFamily: baseFont },
  headerBtnLeft: { marginLeft: 0, justifyContent: 'center', alignItems: 'flex-start', width: 40, height: 40 },
  headerBtnRight: { marginRight: 0, justifyContent: 'center', alignItems: 'flex-end', width: 40, height: 40 },
  listContent: { paddingHorizontal: 16, paddingVertical: 8 },
  itemContainer: { flexDirection: 'row', backgroundColor: COLORS.itemBg, borderRadius: 8, padding: 12, marginBottom: 6, alignItems: 'center' },
  itemImage: { width: 56, height: 56, borderRadius: 6, marginRight: 14, backgroundColor: 'transparent' },
  itemImagePlaceholder: { justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.header },
  itemTextContainer: { flex: 1, justifyContent: 'center' },
  itemTitle: { fontSize: 16, fontWeight: 'bold', color: COLORS.textMain, marginBottom: 4, fontFamily: baseFont },
  itemDesc: { fontSize: 13, color: COLORS.textMuted, fontFamily: baseFont },
  settingsBody: { flex: 1, paddingHorizontal: 20, paddingVertical: 20 },
  switchContainer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 40, marginTop: 10 },
  switchLabel: { fontSize: 16, color: COLORS.textMain, fontFamily: baseFont },
  updateBtn: { backgroundColor: COLORS.textMain, padding: 15, borderRadius: 8, alignItems: 'center' },
  updateBtnRow: { flexDirection: 'row', alignItems: 'center' },
  updateBtnText: { color: COLORS.background, fontSize: 16, fontWeight: 'bold', fontFamily: baseFont },
  updateBtnDots: { width: 22, textAlign: 'left' },
  floatingInputContainer: { position: 'relative', marginTop: 10, marginBottom: 5 },
  floatingLabel: { position: 'absolute', left: 0, fontFamily: baseFont, zIndex: 1 },
  floatingInput: { borderBottomWidth: 1, color: COLORS.textMain, fontSize: 18, paddingVertical: 10, fontFamily: baseFont },
  hintText: { fontSize: 12, color: COLORS.textMuted, fontFamily: baseFont, marginBottom: 20 },
  aboutBox: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 20, borderTopWidth: 1, borderTopColor: COLORS.header },
  aboutRow: { flexDirection: 'row', alignItems: 'center' },
  aboutUpdate: { color: COLORS.link, textDecorationLine: 'underline' },
  aboutLink: { flexDirection: 'row', alignItems: 'center', marginTop: 16 },
  aboutLinkText: { fontSize: 13, color: COLORS.textMuted, fontFamily: baseFont, marginLeft: 8, textDecorationLine: 'underline' },
  aboutIcon: { width: 54, height: 54, borderRadius: 12, marginRight: 14, backgroundColor: COLORS.itemBg },
  aboutTextBox: { flex: 1 },
  aboutName: { fontSize: 16, fontWeight: 'bold', color: COLORS.textMain, fontFamily: baseFont, marginBottom: 4 },
  aboutLine: { fontSize: 13, color: COLORS.textMuted, fontFamily: baseFont }
});
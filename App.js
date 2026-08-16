import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  StyleSheet, Text, View, FlatList, Image, TouchableOpacity,
  ActivityIndicator, Alert, Platform, BackHandler, Switch, Animated, TextInput
} from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';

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
  switchOn: '#4fc3f7'
};

const baseFont = Platform.OS === 'web' ? '"Trebuchet MS", sans-serif' : 'sans-serif';

let isAppStarted = false;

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

const syncApps = async (serverUrl, isManual = false) => {
  try {
    let cleanUrl = (serverUrl || 'fcalc.fonerius.com').trim().replace(/\/+$/, '');
    if (!cleanUrl.startsWith('http')) {
      cleanUrl = `https://${cleanUrl}`;
    }

    const response = await fetch(`${cleanUrl}/index.php`);

    if (!response.ok) {
      throw new Error(`Код ${response.status}`);
    }

    const remoteList = await response.json();

    if (!Array.isArray(remoteList)) {
      throw new Error('Сервер вернул неверный формат');
    }

    const localDataStr = await AsyncStorage.getItem('@fcalc_apps');
    let localList = localDataStr ? JSON.parse(localDataStr) : [];

    for (let remoteItem of remoteList) {
      if (Platform.OS === 'web') {
        remoteItem.localUri = `${cleanUrl}${remoteItem.url}`;
      } else {
        let localItem = localList.find(i => i.id === remoteItem.id);
        if (!localItem || localItem.hash !== remoteItem.hash) {
          const fileUri = `${FileSystem.documentDirectory}${remoteItem.id}.html`;
          await FileSystem.downloadAsync(`${cleanUrl}${remoteItem.url}`, fileUri);
          remoteItem.localUri = fileUri;
        } else {
          remoteItem.localUri = localItem.localUri;
        }
      }
    }
    await AsyncStorage.setItem('@fcalc_apps', JSON.stringify(remoteList));
    return remoteList;
  } catch (error) {
    if (isManual) {
      throw error;
    }
    const localDataStr = await AsyncStorage.getItem('@fcalc_apps');
    return localDataStr ? JSON.parse(localDataStr) : [];
  }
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
      <Image source={{ uri: item.image }} style={styles.itemImage} />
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
          contentContainerStyle={{ paddingHorizontal: 25, paddingVertical: 20 }}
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
  const [serverUrl, setServerUrl] = useState('');
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [updating, setUpdating] = useState(false);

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

  return (
    <View style={styles.container}>
      <View style={{ paddingHorizontal: 25, paddingVertical: 20 }}>
        <FloatingInput
          label="Адрес сервера"
          value={serverUrl}
          onChangeText={(val) => {
            let cleanVal = val.replace(/\s/g, '');
            setServerUrl(cleanVal);
            AsyncStorage.setItem('@fcalc_server', cleanVal);
          }}
        />
        <Text style={styles.hintText}>По умолчанию: fcalc.fonerius.com</Text>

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
          <Text style={styles.updateBtnText}>{updating ? 'Обновление...' : 'Обновить список сейчас'}</Text>
        </TouchableOpacity>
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
              <TouchableOpacity onPress={() => navigation.goBack()} style={{ marginRight: 20, marginLeft: 15 }}>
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
  headerBtnLeft: { marginLeft: 15, justifyContent: 'center', alignItems: 'flex-start', width: 40, height: 40 },
  headerBtnRight: { marginRight: 15, justifyContent: 'center', alignItems: 'flex-end', width: 40, height: 40 },
  itemContainer: { flexDirection: 'row', backgroundColor: COLORS.itemBg, borderRadius: 8, padding: 10, marginBottom: 10, alignItems: 'center' },
  itemImage: { width: 50, height: 50, borderRadius: 6, marginRight: 15, backgroundColor: 'transparent' },
  itemTextContainer: { flex: 1, justifyContent: 'center' },
  itemTitle: { fontSize: 16, fontWeight: 'bold', color: COLORS.textMain, marginBottom: 4, fontFamily: baseFont },
  itemDesc: { fontSize: 13, color: COLORS.textMuted, fontFamily: baseFont },
  switchContainer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 40, marginTop: 10 },
  switchLabel: { fontSize: 16, color: COLORS.textMain, fontFamily: baseFont },
  updateBtn: { backgroundColor: COLORS.textMain, padding: 15, borderRadius: 8, alignItems: 'center' },
  updateBtnText: { color: COLORS.background, fontSize: 16, fontWeight: 'bold', fontFamily: baseFont },
  floatingInputContainer: { position: 'relative', marginTop: 10, marginBottom: 5 },
  floatingLabel: { position: 'absolute', left: 0, fontFamily: baseFont, zIndex: 1 },
  floatingInput: { borderBottomWidth: 1, color: COLORS.textMain, fontSize: 18, paddingVertical: 10, fontFamily: baseFont },
  hintText: { fontSize: 12, color: COLORS.textMuted, fontFamily: baseFont, marginBottom: 20 }
});
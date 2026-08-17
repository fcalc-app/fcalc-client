# fcalc-client

Мобильное приложение (Expo / React Native) + PHP-индексатор. Сервер отдаёт список HTML страниц, клиент скачивает их себе и открывает офлайн.

### Первый запуск после клона

```bash
npm install
```

### Дебаг на телефоне

Телефон подключён по USB, включена отладка по USB.

```bash
npx expo run:android
```

Первый запуск долгий (генерируются папки `android/` и `ios/`).
Если Android SDK не находится, можно создать `android/local.properties` и прописать путь к sdk от android studio:

```properties
sdk.dir=C:/Users/ronin/AppData/Local/Android/Sdk
```

### Релизная сборка APK

```bash
npx expo prebuild --platform android
cd android
./gradlew assembleRelease
```

Готовый файл: `android/app/build/outputs/apk/release/app-release.apk`.

### Уменьшить размер APK

По умолчанию в APK лежат нативные библиотеки под все 4 архитектуры.

**Только arm64**. В `android/gradle.properties`:

```properties
reactNativeArchitectures=arm64-v8a
```

Полезное:
- `npx expo start --web` - быстро глянуть в браузере.
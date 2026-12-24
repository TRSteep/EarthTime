# Android

Нативная Java Activity и встроенный Three.js frontend. HTTPS-источник `app.earthtime.local` обслуживается исключительно из APK через WebViewClient; внешние переходы запрещены, разрешения INTERNET нет. Android 10+, WebGL 2.

Сборка в PowerShell из корня: `scripts/build-android.ps1`. Нужны Node 22.12+, frontend зависимости (`cd frontend; pnpm install --frozen-lockfile`), JDK и Android SDK platforms/android-36, build-tools/36.0.0. Параметры `-AndroidSdk`, `-JavaHome` задают пути.

Результат — `build/android/EarthTime-Android-1.1.4.apk` и SHA256SUMS.txt. Ключ подписи создаётся при первой сборке в игнорируемой `.cache/android/release.jks`; пароль — `.cache/android/signing.txt`. Сохраните оба файла в резервной копии для совместимых обновлений. Не публикуйте их.

Тест: установите APK на отдельный эмулятор, отключите на нём Wi-Fi/мобильную сеть и выполните `scripts/test-android.ps1 -Device emulator-5556`. Тестовый APK подписывается тем же ключом, устанавливается отдельно и запускает инструментальные проверки реального WebView. Desktop Go/Wails используется отдельно; на Android часы обслуживает Intl в WebView.

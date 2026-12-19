# Сборка из исходников и публикация

> **Неофициальная версия.** При публикации сборок сохраняйте отметку «неофициальный клиент».

## Требования

- Node.js ≥ 20 и npm.
- Linux x86_64 для десктоп-сборок (Electron).
- Для цели **rpm**: пакет `rpm` (`rpmbuild`) — `sudo apt install rpm` / `sudo dnf install rpm-build`.
- Для UI-тестов: браузеры Playwright (`npx playwright install chromium`).

## Команды

```bash
npm install            # зависимости
npm run dev            # локальный сервер + vite (http://127.0.0.1:5173)
npm run build          # tsc + vite build → dist/
npm run desktop        # build + запуск Electron-окна (electron .)
npm run dist:linux     # build + AppImage + deb + rpm → release/
npm run dist:rpm       # только rpm
npm run preview        # локальный сервер в production-режиме (раздаёт dist/)
```

Артефакты в `release/`:
`Telemost-<version>-x86_64.AppImage`, `Telemost-<version>-amd64.deb`, `Telemost-<version>-x86_64.rpm`.

Конфигурация упаковки: [`electron-builder.yml`](../electron-builder.yml)
(цели AppImage/deb/rpm, иконка `build/icon.png`, extraResources: `dist/`, `server.mjs`, иконка).

## Иконка

Мастер-иконка: [`build/icon.svg`](../build/icon.svg). Растеризация во все размеры и превью:

```bash
node scripts/render-icons.mjs   # build/icons/icon-<size>.png, public/favicon*, artifacts/icon-preview.png
```

## Тесты

```bash
npm run test:ui        # Playwright, 12 сценариев (desktop + mobile)
npm run test:desktop   # Electron-тест обёртки/gate/встречи/переключения режимов
npm run test:launch    # регрессия запуска: занятый порт, переиспользование сервера
npm run test:oauth     # тест OAuth-сервера
```

Особенности окружения (важно):

- **Перед UI-тестами остановите установленный клиент**, иначе Playwright переиспользует его
  production-сервер на 5173 со старым `dist/`:
  `pkill -f 'squashfs-root/telemost-desktop'`.
- **Перед desktop-тестом соберите `dist/`** (`npm run build`): `electron .` всегда поднимает
  сервер в production-режиме и раздаёт именно `dist/`.
- При нехватке inotify-ватчей (ENOSPC) запускайте UI-тесты с polling:
  `CHOKIDAR_USEPOLLING=true CHOKIDAR_INTERVAL=1500 npx playwright test`.
- Desktop-тест использует **изолированный профиль** (`TELEMOST_DESKTOP_USER_DATA`, временный
  каталог), чтобы не зависеть от реальной сессии входа и всегда стартовать с экрана авторизации.

## Публикация (открытый репозиторий + сборки)

Репозиторий публичный; сборки и скриншоты прикрепляются к релизу.

```bash
git init && git add -A && git commit -m "…"
gh repo create telemost-desktop --public --source . --push
# релиз с артефактами и скриншотами:
gh release create v1.0.0 \
  release/Telemost-1.0.0-x86_64.AppImage \
  release/Telemost-1.0.0-amd64.deb \
  release/Telemost-1.0.0-x86_64.rpm \
  docs/screenshots/*.png \
  --title "v1.0.0 — неофициальный клиент" --notes "…"
```

В описании релиза и README обязательно указывайте: **неофициальная версия, не связана с Яндексом**.
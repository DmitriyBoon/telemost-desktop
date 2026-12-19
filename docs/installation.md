# Установка

> **Неофициальная версия.** Клиент не связан с Яндексом и не поддерживается им.

Готовые сборки публикуются в [Releases](https://github.com/DmitriyBoon/telemost-desktop/releases):
`Telemost-<версия>-x86_64.AppImage`, `Telemost-<версия>-amd64.deb`, `Telemost-<версия>-x86_64.rpm`.

## 1. AppImage — универсальный вариант (любой дистрибутив x86_64)

Подходит Fedora, Arch, Manjaro, openSUSE, ALT, Astra, Debian, Ubuntu и др.

```bash
chmod +x Telemost-1.0.0-x86_64.AppImage
./Telemost-1.0.0-x86_64.AppImage
```

Если в системе нет FUSE2 (частый случай на минимальных образах):

```bash
./Telemost-1.0.0-x86_64.AppImage --appimage-extract-and-run
```

Либо распаковать один раз и запускать бинарник:

```bash
./Telemost-1.0.0-x86_64.AppImage --appimage-extract
./squashfs-root/telemost-desktop --ozone-platform=x11
```

Интеграция в меню (опционально): создайте `~/.local/share/applications/telemost.desktop`
(образец — в разделе «Ярлык» ниже) и положите иконки в
`~/.local/share/icons/hicolor/<размер>/apps/telemost.png`.

## 2. deb — Debian / Ubuntu / Mint / Pop!_OS / Astra / ALT

```bash
sudo apt install ./Telemost-1.0.0-amd64.deb
```

`apt install ./…` сам подтянет зависимости (libgtk-3, libnss3, libasound2, libnotify и др.).
Удаление: `sudo apt remove telemost-desktop`.

## 3. rpm — Fedora / RHEL / CentOS / openSUSE

```bash
# Fedora / RHEL / CentOS
sudo dnf install ./Telemost-1.0.0-x86_64.rpm

# openSUSE
sudo zypper install ./Telemost-1.0.0-x86_64.rpm
```

Зависимости rpm: `gtk3`, `nss`, `alsa-lib`, `libnotify`, `libXScrnSaver`, `libsecret`.
Удаление: `sudo dnf remove telemost-desktop` / `sudo zypper remove telemost-desktop`.

## 4. Ярлык и иконка (для AppImage / ручной установки)

`~/.local/share/applications/telemost.desktop`:

```ini
[Desktop Entry]
Type=Application
Name=Телемост
Comment=Неофициальный клиент Яндекс Телемоста — чаты, календарь и видеовстречи
Exec=/путь/к/telemost-desktop --ozone-platform=x11 %U
Icon=telemost
Terminal=false
Categories=Network;InstantMessaging;VideoConference;
Keywords=telemost;yandex;chat;video;meeting;телемост;яндекс;чат;встреча;
StartupNotify=true
StartupWMClass=telemost-desktop
```

Иконки: скопируйте `telemost.png` нужных размеров (16…512) в
`~/.local/share/icons/hicolor/<WxH>/apps/`, затем обновите кэш:

```bash
gtk-update-icon-cache -f -t ~/.local/share/icons/hicolor
update-desktop-database ~/.local/share/applications
```

## 5. Требования и совместимость

- **Архитектура:** x86_64. ARM (aarch64) не собирается.
- **glibc:** ≥ 2.28 → Debian 10+, Ubuntu 18.04+, Mint 19+, Fedora 30+, Arch/Manjaro,
  openSUSE 15+, ALT 9+, Astra 1.7+.
- **Дисплей:** X11 нативно; Wayland-сессии (GNOME/KDE) работают через XWayland
  (приложение форсирует `--ozone-platform=x11`).
- **Трей:** KDE Plasma, XFCE, Cinnamon, MATE — из коробки; GNOME — установите расширение
  AppIndicator / Tray Icons. Без трея фон всё равно работает, окно возвращается повторным запуском.
- **Уведомления:** libnotify + демон уведомлений (есть в GNOME/KDE/XFCE/Cinnamon/MATE).
- **Проверено на:** Ubuntu 26.04 LTS (X11).

## 6. Первый запуск

1. Запустите «Телемост» из меню или бинарник.
2. Откроется экран **«Вход в Телемост»** → «Войти через Яндекс ID».
3. Введите логин/пароль **на официальной странице Яндекса** внутри окна.
4. После входа откроются чаты и звонки; Почта/Диск скрыты.

Если нужен собственный интерфейс с живыми чатами через API — см.
[configuration.md](configuration.md), раздел «OAuth-подключение».

## 7. Обновление и удаление

- **AppImage:** скачайте новый файл и замените старый.
- **deb:** `sudo apt install ./новый.deb`.
- **rpm:** `sudo dnf install ./новый.rpm` (обновит пакет).
- Профиль (сессия входа, настройки) хранится в `~/.config/telemost-desktop/` и сохраняется при обновлении.
  Полный сброс: удалите этот каталог (при закрытом приложении).

## 8. Диагностика запуска

**Ошибка «The SUID sandbox helper binary was found, but is not configured correctly…
chrome-sandbox is owned by root and has mode 4755».** Chromium проверяет песочницу **до**
загрузки кода приложения: на ядрах Ubuntu 24.04+/26.04 (`apparmor_restrict_unprivileged_userns=1`)
без настроенного setuid-хелпера он молча завершает процесс — окно не появляется или появляется
пустым. Поэтому в Linux клиент запускается **без песочницы Chromium**: флаг `--no-sandbox`
прописан в ярлыке `.desktop`, в `executableArgs` сборок AppImage/deb/rpm и в обёртке
`telemost-desktop` установленной копии. Это осознанное решение для неофициальной обёртки;
изоляция вкладок и сайт-изоляция при этом сохраняются.

Чтобы вернуть полную песочницу на своей машине:

```bash
sudo chown root:root ~/.local/opt/telemost/squashfs-root/chrome-sandbox
sudo chmod 4755 ~/.local/opt/telemost/squashfs-root/chrome-sandbox
# затем уберите --no-sandbox из Exec ярлыка
```

Для AppImage, запускаемого двойным кликом без интеграции в меню, добавляйте флаг вручную:
`./Telemost-1.0.0-x86_64.AppImage --no-sandbox` (или `--appimage-extract-and-run --no-sandbox`).

**Порт 5173 занят.** Если порт держит уже работающий сервер Телемоста (например, остался после
закрытия окна), клиент подключается к нему и открывается как обычно. Если порт занят посторонним
приложением, сервер стартует на свободном порту, а в уведомлении и логе указывается новый адрес.
Веб-обёртка при этом работает полностью; для OAuth-входа собственного интерфейса callback в
Яндекс OAuth должен совпадать с портом сервера (`http://127.0.0.1:<порт>/api/yandex/callback`).

**Окно открылось, но интерфейс не загрузился.** Показывается карточка ошибки с кодом и кнопкой
«Повторить» (автоповтор через 5 с). Частые причины: порт занят посторонним процессом (см. выше)
или отсутствует сборка `dist/` при запуске из исходников — выполните `npm run build`.

**Осиротевший сервер.** Сервер завершается вместе с обёрткой (обработка SIGTERM/SIGINT и
контроль PID родителя): после принудительного закрытия порт не остаётся занятым. Если порт
всё же занят посторонним процессом, клиент сам уходит на свободный порт и сообщает адрес.

**Логи.** Запустите бинарник из терминала — сервер и ошибки пишутся в stdout/stderr:

```bash
~/.local/opt/telemost/squashfs-root/telemost-desktop --ozone-platform=x11
```

Ошибки встроенного окна («Встроенное окно: ошибка загрузки…») логируются и вызывают
автоперезагрузку гостя (до трёх попыток), поэтому пустое окно само восстанавливается.

Сообщение `MESA-LOADER: failed to open dri …` безвредно: это запасной программный рендеринг GPU.
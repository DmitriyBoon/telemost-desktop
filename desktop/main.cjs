const { app, BrowserWindow, Menu, Notification, Tray, desktopCapturer, dialog, ipcMain, nativeImage, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { join } = require('node:path');

if (process.env.TELEMOST_DESKTOP_USER_DATA) app.setPath('userData', process.env.TELEMOST_DESKTOP_USER_DATA);

const port = Number(process.env.TELEMOST_DESKTOP_PORT || 5173);
const origin = `http://127.0.0.1:${port}`;
let serverProcess;
let mainWindow;
let telemostWindow;
let tray;
let quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();

ipcMain.handle('telemost:open-external', (_event, url) => {
  if (typeof url === 'string' && url.startsWith('https://')) void shell.openExternal(url);
});

ipcMain.handle('telemost:show-window', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  mainWindow.show();
  mainWindow.focus();
});

function getIconPath() {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '..', 'build', 'icon.png');
}

function isTelemostWebUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'telemost.yandex.ru' ||
      parsed.hostname === 'telemost.yandex.com' ||
      parsed.hostname.endsWith('.yandex.ru') ||
      parsed.hostname.endsWith('.yandex.net') ||
      parsed.hostname.endsWith('.edna.ru')
    );
  } catch {
    return false;
  }
}

function configureTelemostSession() {
  const allowedPermissions = ['media', 'mediaKeySystem', 'notifications', 'fullscreen', 'clipboard-sanitized-write', 'display-capture'];
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.includes(permission));
  });
  const telemostSession = session.fromPartition('persist:telemost');
  telemostSession.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36');
  telemostSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.includes(permission));
  });
  if (typeof telemostSession.setDisplayMediaRequestHandler === 'function') {
    telemostSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        if (sources[0]) {
          callback({ video: sources[0] });
          return;
        }
      } catch {
        // Fallback when display capture is cancelled or unavailable.
      }
      callback({});
    });
  }
}

function openTelemostWindow(targetUrl = 'https://telemost.yandex.ru/') {
  const safeUrl = isTelemostWebUrl(targetUrl) ? targetUrl : 'https://telemost.yandex.ru/';
  if (telemostWindow && !telemostWindow.isDestroyed()) {
    if (telemostWindow.isMinimized()) telemostWindow.restore();
    telemostWindow.show();
    telemostWindow.focus();
    if (telemostWindow.webContents.getURL() !== safeUrl) {
      void telemostWindow.loadURL(safeUrl);
    }
    return telemostWindow;
  }

  configureTelemostSession();
  telemostWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 420,
    minHeight: 600,
    title: 'Яндекс Телемост — звонки и чаты',
    icon: getIconPath(),
    backgroundColor: '#1c1d1f',
    autoHideMenuBar: true,
    webPreferences: {
      partition: 'persist:telemost',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  telemostWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isTelemostWebUrl(url)) {
      void telemostWindow.loadURL(url);
      return { action: 'deny' };
    }
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  telemostWindow.on('closed', () => {
    telemostWindow = null;
  });

  void telemostWindow.loadURL(safeUrl);
  return telemostWindow;
}

function setupTray() {
  if (tray || process.env.TELEMOST_DISABLE_TRAY === '1') return;
  try {
    const iconImage = nativeImage.createFromPath(getIconPath()).resize({ width: 22, height: 22 });
    tray = new Tray(iconImage);
    tray.setToolTip('Телемост — чаты, календарь и видеовстречи');
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Открыть Телемост',
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) {
            createWindow();
            return;
          }
          mainWindow.show();
          mainWindow.focus();
        },
      },
      {
        label: 'Чаты и звонки (веб-режим в окне)',
        click: () => openTelemostWindow('https://telemost.yandex.ru/'),
      },
      { type: 'separator' },
      {
        label: 'Выйти полностью',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow();
        return;
      }
      if (mainWindow.isVisible()) {
        mainWindow.focus();
      } else {
        mainWindow.show();
      }
    });
  } catch {
    // Tray may be unavailable in headless test environments.
  }
}

function startServer() {
  const projectRoot = join(__dirname, '..');
  const appRoot = app.isPackaged ? join(process.resourcesPath, 'app') : projectRoot;
  const serverPath = app.isPackaged ? join(process.resourcesPath, 'server.mjs') : join(projectRoot, 'server.mjs');

  serverProcess = spawn(process.execPath, [serverPath, '--production', '--port', String(port)], {
    cwd: appRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      TELEMOST_APP_ROOT: appRoot,
      TELEMOST_ENV_FILE: app.isPackaged ? join(app.getPath('userData'), '.env') : join(projectRoot, '.env'),
      TELEMOST_TOKEN_FILE: app.isPackaged ? join(app.getPath('userData'), 'telemost-oauth.json') : join(projectRoot, '.data', 'telemost-oauth.json'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProcess.stdout.on('data', (chunk) => console.log(chunk.toString().trim()));
  serverProcess.stderr.on('data', (chunk) => console.error(chunk.toString().trim()));
  serverProcess.once('exit', (code) => {
    if (!quitting) {
      dialog.showErrorBox('Телемост', `Локальный сервер остановлен (код ${code}). Проверьте, свободен ли порт ${port}.`);
      app.quit();
    }
  });
}

async function waitForServer() {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (serverProcess.exitCode !== null) throw new Error('Server exited before startup');
    try {
      const response = await fetch(`${origin}/api/telemost/status`);
      if (response.ok) return;
    } catch {
      // The local server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Server startup timed out');
}

function createWindow() {
  const icon = getIconPath();
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 360,
    minHeight: 640,
    show: false,
    title: 'Телемост',
    icon,
    backgroundColor: '#f7f7f5',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      backgroundThrottling: false,
      preload: join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.on('did-attach-webview', (_event, guest) => {
    guest.setBackgroundThrottling(false);
    guest.setWindowOpenHandler(({ url }) => {
      if (isTelemostWebUrl(url)) {
        void guest.loadURL(url);
        return { action: 'deny' };
      }
      if (url.startsWith('https://')) void shell.openExternal(url);
      return { action: 'deny' };
    });
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://telemost.yandex.')) {
      openTelemostWindow(url);
      return { action: 'deny' };
    }
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin === origin) return;
    event.preventDefault();
    if (url.startsWith('https://')) void shell.openExternal(url);
  });
  mainWindow.on('close', (event) => {
    if (!quitting && tray) {
      event.preventDefault();
      mainWindow.hide();
      if (Notification.isSupported()) {
        new Notification({
          title: 'Телемост работает в фоне',
          body: 'Приложение свёрнуто в системный трей и продолжает отслеживать встречи.',
          icon: getIconPath(),
        }).show();
      }
    }
  });
  void mainWindow.loadURL(origin);
}

app.whenReady().then(async () => {
  try {
    startServer();
    await waitForServer();
    configureTelemostSession();
    setupTray();
    createWindow();
  } catch (error) {
    dialog.showErrorBox('Телемост', error instanceof Error ? error.message : 'Не удалось запустить приложение.');
    app.quit();
  }
});

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && serverProcess?.exitCode === null) createWindow();
  else if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => {
  if (!tray) app.quit();
});
app.on('before-quit', () => {
  quitting = true;
  if (serverProcess?.exitCode === null) serverProcess.kill('SIGTERM');
});

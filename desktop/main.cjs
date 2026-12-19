const { app, BrowserWindow, Menu, Notification, Tray, desktopCapturer, dialog, ipcMain, nativeImage, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { createServer } = require('node:net');
const { join } = require('node:path');

if (process.env.TELEMOST_DESKTOP_USER_DATA) app.setPath('userData', process.env.TELEMOST_DESKTOP_USER_DATA);

const preferredPort = Number(process.env.TELEMOST_DESKTOP_PORT || 5173);
let port = preferredPort;
let origin = `http://127.0.0.1:${port}`;
let serverProcess;
let mainWindow;
let telemostWindow;
let tray;
let quitting = false;
let gpuFailures = 0;

applyLinuxGpuWorkaround();

if (!app.requestSingleInstanceLock()) app.quit();

// AppImage runs from a ro,nosuid FUSE mount, so the setuid sandbox helper cannot
// execute there; kernels restricting unprivileged userns then deny the namespace
// fallback and Chromium aborts with "GPU process isn't usable".
function applyLinuxGpuWorkaround() {
  if (process.platform !== 'linux') return;
  const mount = executableMount();
  const sandboxUnavailable = !mount || mount.options.includes('nosuid') || mount.fstype.startsWith('fuse');
  if (process.env.TELEMOST_GPU_FALLBACK === '1') {
    app.commandLine.appendSwitch('disable-gpu-sandbox');
    app.commandLine.appendSwitch('disable-gpu');
  } else if (sandboxUnavailable && usernsRestricted()) {
    app.commandLine.appendSwitch('disable-gpu-sandbox');
  }
}

function executableMount() {
  try {
    const exe = process.execPath;
    let best = null;
    for (const line of readFileSync('/proc/self/mountinfo', 'utf8').split('\n')) {
      const fields = line.split(' ');
      const separator = fields.indexOf('-');
      if (separator < 6) continue;
      const mountPoint = fields[4].replace(/\\040/g, ' ');
      const prefix = mountPoint === '/' ? '/' : `${mountPoint}/`;
      if (!exe.startsWith(prefix)) continue;
      if (!best || mountPoint.length > best.mountPoint.length) {
        best = { mountPoint, options: fields[5].split(','), fstype: fields[separator + 1] };
      }
    }
    return best;
  } catch {
    return null;
  }
}

function usernsRestricted() {
  try {
    if (readFileSync('/proc/sys/kernel/unprivileged_userns_clone', 'utf8').trim() === '0') return true;
  } catch {
    // sysctl is absent on kernels without the Debian/Ubuntu patch.
  }
  try {
    return readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1';
  } catch {
    return false;
  }
}

app.on('child-process-gone', (_event, details) => {
  if (details.type !== 'GPU' || (details.reason !== 'launch-failed' && details.reason !== 'crashed')) return;
  gpuFailures += 1;
  if (gpuFailures < 2 || process.env.TELEMOST_GPU_FALLBACK === '1') return;
  process.env.TELEMOST_GPU_FALLBACK = '1';
  app.relaunch({ args: process.argv.slice(1) });
  app.exit(0);
});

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
  if (!existsSync(join(appRoot, 'dist', 'index.html'))) {
    throw new Error(`Не найдена сборка интерфейса (${join(appRoot, 'dist')}). Выполните npm run build и повторите запуск.`);
  }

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
    if (serverProcess && serverProcess.exitCode !== null) throw new Error('Server exited before startup');
    try {
      const response = await fetch(`${origin}/api/telemost/ping`);
      if (response.ok) return;
    } catch {
      // The local server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Server startup timed out');
}

function probeTelemostServer(candidatePort) {
  return fetch(`http://127.0.0.1:${candidatePort}/api/telemost/ping`, { signal: AbortSignal.timeout(700) })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => body?.app === 'telemost-desktop')
    .catch(() => false);
}

function isPortBusy(candidatePort) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(true));
    probe.listen(candidatePort, '127.0.0.1', () => probe.close(() => resolve(false)));
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const assigned = probe.address().port;
      probe.close(() => resolve(assigned));
    });
  });
}

async function resolvePort() {
  if (await probeTelemostServer(preferredPort)) return { port: preferredPort, reuse: true };
  if (!(await isPortBusy(preferredPort))) return { port: preferredPort, reuse: false };
  return { port: await findFreePort(), reuse: false, displaced: true };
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

  mainWindow.once('ready-to-show', () => {
    clearTimeout(showFallback);
    mainWindow.show();
  });
  const showFallback = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
  }, 7000);
  mainWindow.on('closed', () => {
    clearTimeout(showFallback);
    mainWindow = null;
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    showLoadError(errorCode, errorDescription);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    if (mainWindow && !mainWindow.isDestroyed()) void mainWindow.loadURL(origin);
  });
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

function showLoadError(errorCode, errorDescription) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const retryUrl = JSON.stringify(origin);
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Телемост</title><style>
    :root{color-scheme:light dark}
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f7f5;color:#24251f;
      font:15px/1.55 -apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
    .card{max-width:520px;padding:36px 40px;background:#fff;border:1px solid #e4e4dc;border-radius:20px;
      box-shadow:0 18px 48px rgba(30,33,22,.12);text-align:center}
    h1{margin:0 0 10px;font-size:21px}
    p{margin:0 0 8px;color:#5c5f52}
    code{background:#f1f1e9;border-radius:6px;padding:2px 6px;font-size:13px}
    a{display:inline-block;margin-top:18px;padding:11px 22px;border-radius:12px;background:#fc0;color:#24251f;
      font-weight:650;text-decoration:none}
    a:hover{background:#ffd633}
    @media (prefers-color-scheme:dark){body{background:#14160e;color:#eceee2}.card{background:#1e2116;border-color:#31352a}
      p{color:#a8ac9c}code{background:#2a2e21}a{color:#24251f}}
  </style></head><body><div class="card">
    <h1>Не удалось открыть интерфейс</h1>
    <p>Локальный сервер не ответил на <code>${origin}</code>.</p>
    <p>Код ошибки: <code>${errorCode}</code> ${String(errorDescription || '').replace(/[<>&]/g, '')}</p>
    <p>Повторная попытка через 5 секунд.</p>
    <a href="${origin}">Повторить сейчас</a>
  </div><script>setTimeout(() => location.replace(${retryUrl}), 5000);</script></body></html>`;
  mainWindow.show();
  void mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

app.whenReady().then(async () => {
  try {
    const resolved = await resolvePort();
    port = resolved.port;
    origin = `http://127.0.0.1:${port}`;
    if (!resolved.reuse) startServer();
    await waitForServer();
    configureTelemostSession();
    setupTray();
    createWindow();
    if (resolved.displaced) {
      // A parent-modal dialog runs a nested GTK loop and freezes the browser UI
      // thread on Linux, so the warning is delivered as a notification instead.
      const message = `Порт ${preferredPort} занят другим приложением — сервер запущен на порту ${port}.`;
      console.warn(message);
      if (Notification.isSupported()) {
        new Notification({
          title: 'Телемост',
          body: `${message} Для OAuth-входа укажите callback http://127.0.0.1:${port}/api/yandex/callback.`,
          icon: getIconPath(),
        }).show();
      }
    }
  } catch (error) {
    dialog.showErrorBox('Телемост', error instanceof Error ? error.message : 'Не удалось запустить приложение.');
    app.quit();
  }
});

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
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

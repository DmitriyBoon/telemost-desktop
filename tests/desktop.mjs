import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from '@playwright/test';
import test from 'node:test';

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('desktop app opens an isolated messenger window', { timeout: 60000 }, async (t) => {
  const port = await freePort();
  const profile = await mkdtemp(join(tmpdir(), 'telemost-desktop-test-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const executablePath = process.env.TELEMOST_DESKTOP_EXECUTABLE;
  const electronApp = await electron.launch({
    ...(executablePath ? { executablePath, args: ['--ozone-platform=x11'] } : { args: ['.', '--ozone-platform=x11'] }),
    env: { ...process.env, TELEMOST_DESKTOP_PORT: String(port), TELEMOST_DISABLE_TRAY: '1', TELEMOST_DESKTOP_USER_DATA: profile },
  });
  t.after(() => electronApp.close());

  const window = await electronApp.firstWindow();
  // Desktop defaults to the full official web client wrapper.
  const shell = window.locator('.web-shell');
  await shell.waitFor();
  assert.equal(await window.locator('webview.web-shell-webview').getAttribute('src'), 'https://telemost.yandex.ru/');
  assert.equal(await window.locator('webview.web-shell-webview').getAttribute('partition'), 'persist:telemost');
  // Authorization is the explicit first step while the web session is logged out.
  await window.locator('.web-gate').waitFor({ timeout: 30000 });
  await window.locator('.web-gate-login').waitFor();
  // Cross-service Mail/Disk rail is hidden inside the guest, leaving only Telemost.
  const railHidden = await electronApp.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview');
    if (!wc) return false;
    return wc.executeJavaScript(`(() => {
      const el = document.querySelector('[data-testid="orb-global-bar-service-list"]');
      return el ? getComputedStyle(el).display === 'none' : true;
    })()`);
  });
  assert.equal(railHidden, true);
  // The gate's login action opens the official Yandex passport inside the wrapper (no credentials entered).
  await window.locator('.web-gate-login').click();
  await window.waitForTimeout(3000);
  const authUrl = await electronApp.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview');
    return wc ? wc.getURL() : '';
  });
  assert.ok(/passport\.yandex/.test(authUrl), `login should open Yandex passport, got ${authUrl}`);
  assert.equal(await window.locator('.web-gate').count(), 0);
  await window.locator('.web-shell-nav button[aria-label="На главную"]').click();
  await window.locator('.web-gate').waitFor({ timeout: 30000 });
  await window.screenshot({ path: 'artifacts/desktop-web-shell.png' });
  await shell.getByRole('button', { name: 'Наш интерфейс' }).click();
  await shell.waitFor({ state: 'detached' });

  await window.getByRole('heading', { name: 'Сообщения', exact: true }).waitFor();
  const state = await window.evaluate(() => ({
    title: document.title,
    processType: typeof process,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
  }));
  assert.equal(state.title, 'Телемост — видеовстречи');
  assert.equal(state.processType, 'undefined');
  assert.equal(state.horizontalOverflow, false);

  const externalNavigation = await electronApp.evaluate(({ shell, webContents }) => {
    const externalUrls = [];
    shell.openExternal = async (url) => {
      externalUrls.push(url);
    };
    let prevented = false;
    webContents.getAllWebContents()[0].emit('will-navigate', {
      preventDefault: () => {
        prevented = true;
      },
    }, 'https://oauth.yandex.ru/authorize?response_type=code');
    return { externalUrls, prevented };
  });
  assert.equal(externalNavigation.prevented, true);
  assert.deepEqual(externalNavigation.externalUrls, ['https://oauth.yandex.ru/authorize?response_type=code']);
  assert.equal(new URL(window.url()).hostname, '127.0.0.1');
  await window.getByRole('heading', { name: 'Сообщения', exact: true }).waitFor();

  await mkdir('artifacts', { recursive: true });
  await window.screenshot({ path: 'artifacts/desktop-window.png', fullPage: true });

  const bridgeType = await window.evaluate(() => typeof window.telemostDesktop?.openExternal);
  assert.equal(bridgeType, 'function');

  await window.locator('.main-nav').getByRole('button', { name: 'Главная', exact: true }).click();
  await window.getByRole('button', { name: /Войти по коду/ }).first().click();
  const dialog = window.getByRole('dialog');
  await dialog.getByPlaceholder('telemost.ru/j/...').fill('https://telemost.yandex.ru/j/desktop-test-room');
  await dialog.getByRole('button', { name: 'Подключиться' }).click();

  const room = window.locator('.meeting-room');
  await room.waitFor();
  const webview = window.locator('webview.meeting-webview');
  assert.equal(await webview.getAttribute('src'), 'https://telemost.yandex.ru/j/desktop-test-room');
  assert.equal(await webview.getAttribute('partition'), 'persist:telemost');
  await window.screenshot({ path: 'artifacts/desktop-meeting-room.png' });

  await electronApp.evaluate(({ shell }) => {
    globalThis.__externalUrls = [];
    shell.openExternal = async (url) => {
      globalThis.__externalUrls.push(url);
    };
  });
  await room.getByRole('button', { name: 'В браузере' }).click();
  const browserUrls = await electronApp.evaluate(() => globalThis.__externalUrls);
  assert.deepEqual(browserUrls, ['https://telemost.yandex.ru/j/desktop-test-room']);

  await room.getByRole('button', { name: 'Завершить встречу' }).click();
  await room.waitFor({ state: 'detached' });
  await window.getByRole('button', { name: /Войти по коду/ }).first().waitFor();

  // Switching back to the full web wrapper works from the custom topbar.
  await window.locator('.web-mode-button').click();
  await window.locator('.web-shell').waitFor();
});

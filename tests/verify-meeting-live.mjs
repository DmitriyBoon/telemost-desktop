import { createServer } from 'node:net';
import { mkdir } from 'node:fs/promises';
import { _electron as electron } from '@playwright/test';

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const port = await freePort();
const electronApp = await electron.launch({
  executablePath: '/home/dboon/.local/opt/telemost/squashfs-root/telemost-desktop',
  args: ['--ozone-platform=x11'],
  env: { ...process.env, TELEMOST_DESKTOP_PORT: String(port), TELEMOST_DISABLE_TRAY: '1' },
});

try {
  const window = await electronApp.firstWindow();
  await window.getByRole('heading', { name: 'Сообщения', exact: true }).waitFor({ timeout: 30000 });
  // Wait until the live integration is fully connected (chats loaded).
  await window.getByText(/Яндекс Телемост ·/).waitFor({ timeout: 60000 });

  // Create a real conference through the connected app UI.
  await window.locator('.main-nav').getByRole('button', { name: 'Главная', exact: true }).click();
  await window.getByRole('button', { name: /Начать сейчас/ }).first().click();
  await window.getByRole('dialog').getByRole('button', { name: 'Начать встречу' }).click();
  for (let i = 0; i < 15; i += 1) {
    await window.waitForTimeout(1000);
    const modal = await window.locator('.modal').textContent().catch(() => null);
    const toast = await window.locator('.toast').textContent().catch(() => null);
    if (modal || toast) console.log(`T${i}`, JSON.stringify({ modal: modal?.slice(0, 120), toast }));
    if (modal && modal.includes('Встреча создана')) break;
  }
  await window.getByRole('heading', { name: 'Встреча создана' }).waitFor({ timeout: 30000 });
  const link = await window.locator('.created-meeting-link span').textContent();
  console.log('REAL_JOIN_URL', link);

  await window.getByRole('button', { name: 'Подключиться в приложении' }).click();
  const room = window.locator('.meeting-room');
  await room.waitFor();

  // Wait for the embedded official client to actually finish loading.
  await window.locator('webview.meeting-webview').waitFor();
  await window.waitForTimeout(9000);

  const ready = await electronApp.evaluate(async ({ webContents }) => {
    const guests = webContents.getAllWebContents().filter((wc) => wc.getType() === 'webview');
    const out = [];
    for (const wc of guests) {
      let text = '';
      try { text = (await wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 400) : ""')); } catch { text = '<no body>'; }
      out.push({ url: wc.getURL(), title: wc.getTitle(), text });
    }
    return out;
  });
  console.log('WEBVIEW_GUESTS', JSON.stringify(ready));

  await mkdir('artifacts', { recursive: true });
  await window.screenshot({ path: 'artifacts/desktop-meeting-live.png' });
  console.log('SCREENSHOT_DONE');
} finally {
  await electronApp.close();
}
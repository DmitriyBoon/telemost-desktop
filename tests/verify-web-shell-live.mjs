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
  await window.locator('.web-shell').waitFor({ timeout: 30000 });
  await window.locator('webview.web-shell-webview').waitFor();
  await window.waitForTimeout(12000);

  const guests = await electronApp.evaluate(async ({ webContents }) => {
    const list = webContents.getAllWebContents().filter((wc) => wc.getType() === 'webview');
    const out = [];
    for (const wc of list) {
      let text = '';
      try { text = await wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 300) : ""'); } catch { text = '<no body>'; }
      out.push({ url: wc.getURL(), title: wc.getTitle(), text });
    }
    return out;
  });
  console.log('WEB_SHELL_GUESTS', JSON.stringify(guests));

  await mkdir('artifacts', { recursive: true });
  await window.screenshot({ path: 'artifacts/desktop-web-shell-live.png' });
  console.log('SCREENSHOT_DONE');
} finally {
  await electronApp.close();
}
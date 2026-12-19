import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from '@playwright/test';
import test from 'node:test';

const projectRoot = join(import.meta.dirname, '..');

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function launchApp(t, port) {
  const profile = await mkdtemp(join(tmpdir(), 'telemost-launch-test-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const executablePath = process.env.TELEMOST_DESKTOP_EXECUTABLE;
  const electronApp = await electron.launch({
    ...(executablePath ? { executablePath, args: ['--ozone-platform=x11'] } : { args: ['.', '--ozone-platform=x11'] }),
    env: { ...process.env, TELEMOST_DESKTOP_PORT: String(port), TELEMOST_DISABLE_TRAY: '1', TELEMOST_DESKTOP_USER_DATA: profile },
  });
  t.after(() => electronApp.close());
  const window = await electronApp.firstWindow();
  await window.locator('.web-shell').waitFor({ timeout: 30000 });
  return window;
}

test('launch reuses a healthy Telemost server already holding the port', { timeout: 90000 }, async (t) => {
  const port = await freePort();
  const orphan = spawn(process.execPath, [join(projectRoot, 'server.mjs'), '--production', '--port', String(port)], {
    cwd: projectRoot,
    env: { ...process.env, TELEMOST_APP_ROOT: projectRoot },
    stdio: 'ignore',
  });
  t.after(() => orphan.kill('SIGTERM'));
  await new Promise((resolve) => setTimeout(resolve, 1200));

  const window = await launchApp(t, port);
  assert.equal(new URL(window.url()).port, String(port));
  assert.equal(orphan.exitCode, null);
});

test('launch moves to a free port when another application holds the port', { timeout: 90000 }, async (t) => {
  const port = await freePort();
  const foreign = createHttpServer((_request, response) => response.end('foreign'));
  await new Promise((resolve) => foreign.listen(port, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => foreign.close(resolve)));

  const window = await launchApp(t, port);
  assert.notEqual(new URL(window.url()).port, String(port));
  await window.locator('.web-shell-title').waitFor();
});
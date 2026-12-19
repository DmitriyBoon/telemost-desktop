import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));

function listen(server, port = 0) {
  return new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function freePort() {
  const server = createNetServer();
  await listen(server);
  const { port } = server.address();
  await close(server);
  return port;
}

async function waitUntilReady(url, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The child may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for the application server');
}

test('authorization code sign-in stores tokens server-side and refreshes them', async (t) => {
  const tokenRequests = [];
  const upstream = createServer(async (request, response) => {
    if (request.url === '/token') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const parameters = Object.fromEntries(new URLSearchParams(body));
      tokenRequests.push(parameters);
      assert.equal(parameters.client_id, 'test-client');
      assert.equal(parameters.client_secret, 'test-secret');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      if (parameters.grant_type === 'authorization_code') {
        assert.equal(parameters.code, 'test-authorization-code');
        return response.end(JSON.stringify({ access_token: 'access-from-code', refresh_token: 'refresh-one', expires_in: -1 }));
      }
      assert.equal(parameters.grant_type, 'refresh_token');
      assert.equal(parameters.refresh_token, 'refresh-one');
      return response.end(JSON.stringify({ access_token: 'access-refreshed', refresh_token: 'refresh-two', expires_in: 3600 }));
    }
    if (request.url === '/v1/telemost-api/users/me') {
      assert.equal(request.headers.authorization, 'OAuth access-refreshed');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ id: 'user-id', display_name: 'Тестовый пользователь' }));
    }
    if (request.url === '/v1/telemost-api/users/search' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const parameters = JSON.parse(body);
      assert.equal(parameters.query, 'Денис');
      assert.equal(request.headers.authorization, 'OAuth access-refreshed');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ items: [{ user: { id: 'denis', chat_id: 'chat-denis', display_name: 'Денис Новиков' }, highlights: [{ field: 'display_name', fragments: ['Денис'] }] }] }));
    }
    if (request.url === '/v1/telemost-api/messages/search' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      assert.equal(JSON.parse(body).query, 'Денис');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ items: [{ message: { id: 900, type: 'text', text: 'Обсуждаем запуск', created_at: '2026-12-18T11:00:00Z', author: { id: 'denis', display_name: 'Денис Новиков' }, chat: { id: 'group/chat', type: 'group' } }, highlights: [{ field: 'text', fragments: ['запуск'] }] }] }));
    }
    if (request.url === '/v1/telemost-api/chats/group%2Fchat/members?limit=100') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ items: [{ user: { id: 'user-id', display_name: 'Тестовый пользователь' }, role: 'admin' }] }));
    }
    if (request.url === '/v1/telemost-api/chats/group%2Fchat/threads/123/messages?limit=100') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ items: [{ id: 901, type: 'text', text: 'Ответ в треде', created_at: '2026-12-18T11:05:00Z', author: { id: 'denis', display_name: 'Денис Новиков' } }] }));
    }
    if (request.url === '/v1/telemost-api/conferences' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const parameters = JSON.parse(body);
      assert.equal(parameters.waiting_room_level, 'ORGANIZATION');
      assert.equal(parameters.is_auto_cloud_recording_enabled, true);
      assert.equal('is_auto_summarization_enabled' in parameters, false);
      assert.deepEqual(parameters.cohosts, [{ email: 'co@example.com' }]);
      response.writeHead(201, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ id: 'conf-1', join_url: 'https://telemost.yandex.ru/j/conf-1' }));
    }
    if (request.url === '/calendar.ics') {
      response.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
      return response.end([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:yandex-cal-1',
        'DTSTART:20261218T110000',
        'DTEND:20261218T120000',
        'SUMMARY:Синхронизация из Яндекс Календаря',
        'DESCRIPTION:Подключайтесь: https://telemost.yandex.ru/j/calendar-room-123',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));
    }
    response.writeHead(404).end();
  });
  await listen(upstream);
  const upstreamAddress = upstream.address();
  const upstreamOrigin = `http://127.0.0.1:${upstreamAddress.port}`;
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'telemost-oauth-'));
  const tokenFile = join(temporaryDirectory, 'session.json');
  const envFile = join(temporaryDirectory, '.env');
  const appPort = await freePort();
  const child = spawn(process.execPath, ['server.mjs', '--production', '--port', String(appPort)], {
    cwd: root,
    env: {
      ...process.env,
      YANDEX_CLIENT_ID: 'test-client',
      YANDEX_CLIENT_SECRET: 'test-secret',
      YANDEX_OAUTH_TOKEN: '',
      YANDEX_OAUTH_TOKEN_URL: `${upstreamOrigin}/token`,
      YANDEX_TELEMOST_API_ROOT: `${upstreamOrigin}/v1/telemost-api`,
      TELEMOST_ENV_FILE: envFile,
      TELEMOST_TOKEN_FILE: tokenFile,
      TELEMOST_ALLOW_LOOPBACK_ICS: '1',
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${appPort}`;
  t.after(async () => {
    child.kill();
    await close(upstream);
    await rm(temporaryDirectory, { recursive: true, force: true });
  });

  await waitUntilReady(`${base}/api/telemost/status`, child);
  const login = await fetch(`${base}/api/yandex/login`, { redirect: 'manual' });
  assert.equal(login.status, 302);
  const authorizationUrl = new URL(login.headers.get('location'));
  assert.equal(authorizationUrl.origin, 'https://oauth.yandex.ru');
  assert.equal(authorizationUrl.pathname, '/authorize');
  assert.equal(authorizationUrl.searchParams.get('response_type'), 'code');
  assert.equal(authorizationUrl.searchParams.get('client_id'), 'test-client');
  assert.equal(authorizationUrl.searchParams.get('redirect_uri'), `${base}/api/yandex/callback`);
  const state = authorizationUrl.searchParams.get('state');
  assert.match(state, /^[a-f0-9]{64}$/);
  assert.equal(login.headers.get('set-cookie'), null);

  const invalidCallback = await fetch(`${base}/api/yandex/callback?code=wrong&state=${'0'.repeat(64)}`);
  assert.equal(invalidCallback.status, 403);
  assert.equal(tokenRequests.length, 0);

  const callback = await fetch(`${base}/api/yandex/callback?code=test-authorization-code&state=${state}`, { redirect: 'manual' });
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), '/?auth=success');
  assert.equal(tokenRequests.length, 1);
  const replayedCallback = await fetch(`${base}/api/yandex/callback?code=test-authorization-code&state=${state}`, { redirect: 'manual' });
  assert.equal(replayedCallback.status, 403);
  assert.equal(tokenRequests.length, 1);
  const initialTokens = JSON.parse(await readFile(tokenFile, 'utf8'));
  assert.equal(initialTokens.accessToken, 'access-from-code');
  assert.equal(initialTokens.refreshToken, 'refresh-one');
  assert.equal((await stat(tokenFile)).mode & 0o777, 0o600);

  const status = await fetch(`${base}/api/telemost/status`);
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.deepEqual(statusBody.user, { id: 'user-id', display_name: 'Тестовый пользователь' });
  assert.equal(statusBody.connected, true);
  assert.equal(statusBody.oauthConfigured, true);
  assert.equal(JSON.stringify(statusBody).includes('access-refreshed'), false);
  assert.equal(tokenRequests.length, 2);
  assert.equal(tokenRequests[1].grant_type, 'refresh_token');
  const refreshedTokens = JSON.parse(await readFile(tokenFile, 'utf8'));
  assert.equal(refreshedTokens.accessToken, 'access-refreshed');
  assert.equal(refreshedTokens.refreshToken, 'refresh-two');

  const search = await fetch(`${base}/api/telemost/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ query: 'Денис' }),
  });
  assert.equal(search.status, 200);
  const searchData = await search.json();
  assert.equal(searchData.users[0].user.display_name, 'Денис Новиков');
  assert.equal(searchData.messages[0].message.text, 'Обсуждаем запуск');
  assert.equal(JSON.stringify(searchData).includes('access-refreshed'), false);

  const members = await fetch(`${base}/api/telemost/members?chat_id=${encodeURIComponent('group/chat')}`);
  assert.equal(members.status, 200);
  assert.equal((await members.json()).items[0].role, 'admin');

  const thread = await fetch(`${base}/api/telemost/thread?chat_id=group%2Fchat&thread_id=123`);
  assert.equal(thread.status, 200);
  assert.equal((await thread.json()).items[0].text, 'Ответ в треде');

  const conference = await fetch(`${base}/api/telemost/conferences`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ waiting_room_level: 'ORGANIZATION', is_auto_cloud_recording_enabled: true, is_auto_summarization_enabled: false, cohosts: [{ email: 'co@example.com' }, { email: 'not-an-email' }] }),
  });
  assert.equal(conference.status, 201);
  assert.equal((await conference.json()).join_url, 'https://telemost.yandex.ru/j/conf-1');

  const logout = await fetch(`${base}/api/yandex/logout`, { method: 'POST' });
  assert.equal(logout.status, 200);
  await assert.rejects(readFile(tokenFile, 'utf8'));
  const signedOutStatus = await (await fetch(`${base}/api/telemost/status`)).json();
  assert.deepEqual(signedOutStatus, { connected: false, oauthConfigured: true });

  const rejectedConfig = await fetch(`${base}/api/yandex/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://example.com' },
    body: JSON.stringify({ clientId: 'malicious-client', clientSecret: 'malicious-secret' }),
  });
  assert.equal(rejectedConfig.status, 403);
  await assert.rejects(readFile(envFile, 'utf8'));

  const savedConfig = await fetch(`${base}/api/yandex/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ clientId: 'new-client', clientSecret: 'new-secret' }),
  });
  assert.equal(savedConfig.status, 200);
  assert.deepEqual(await savedConfig.json(), { oauthConfigured: true });
  const envContents = await readFile(envFile, 'utf8');
  assert.match(envContents, /YANDEX_CLIENT_ID="new-client"/);
  assert.match(envContents, /YANDEX_CLIENT_SECRET="new-secret"/);
  assert.equal((await stat(envFile)).mode & 0o777, 0o600);
  const reconfiguredLogin = await fetch(`${base}/api/yandex/login`, { redirect: 'manual' });
  const reconfiguredUrl = new URL(reconfiguredLogin.headers.get('location'));
  assert.equal(reconfiguredUrl.searchParams.get('client_id'), 'new-client');

  const crossOriginLogout = await fetch(`${base}/api/yandex/logout`, {
    method: 'POST',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(crossOriginLogout.status, 403);

  const syncedCalendar = await fetch(`${base}/api/calendar/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ icsUrl: `${upstreamOrigin}/calendar.ics` }),
  });
  assert.equal(syncedCalendar.status, 200);
  const syncedData = await syncedCalendar.json();
  assert.equal(syncedData.syncedMeetings.length, 1);
  assert.equal(syncedData.syncedMeetings[0].title, 'Синхронизация из Яндекс Календаря');
  assert.equal(syncedData.syncedMeetings[0].joinUrl, 'https://telemost.yandex.ru/j/calendar-room-123');
});

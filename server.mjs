import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';

const root = process.env.TELEMOST_APP_ROOT || process.cwd();
const envFile = process.env.TELEMOST_ENV_FILE || join(root, '.env');

try {
  process.loadEnvFile(envFile);
} catch {
  // The application also works in demo mode without a local .env file.
}
const production = process.argv.includes('--production');
const portFlag = process.argv.indexOf('--port');
const port = Number(portFlag >= 0 ? process.argv[portFlag + 1] : process.env.PORT || 5173);
const host = '127.0.0.1';
const apiRoot = process.env.YANDEX_TELEMOST_API_ROOT || 'https://cloud-api.yandex.net/v1/telemost-api';
const oauthTokenUrl = process.env.YANDEX_OAUTH_TOKEN_URL || 'https://oauth.yandex.ru/token';
const redirectUri = process.env.YANDEX_REDIRECT_URI || `http://${host}:${port}/api/yandex/callback`;
const tokenFile = process.env.TELEMOST_TOKEN_FILE || join(root, '.data', 'telemost-oauth.json');
const calendarFile = process.env.TELEMOST_CALENDAR_FILE || join(dirname(tokenFile), 'telemost-calendar.json');
let oauthTokens = null;
let pendingOAuth = null;
let refreshPromise = null;
let calendarState = { meetings: [], icsUrl: '', syncedMeetings: [], lastSyncedAt: null };
try {
  oauthTokens = JSON.parse(await readFile(tokenFile, 'utf8'));
} catch {
  // No saved session is expected before the first sign-in.
}
try {
  const parsedCalendar = JSON.parse(await readFile(calendarFile, 'utf8'));
  if (parsedCalendar && typeof parsedCalendar === 'object') {
    calendarState = {
      meetings: Array.isArray(parsedCalendar.meetings) ? parsedCalendar.meetings : [],
      icsUrl: typeof parsedCalendar.icsUrl === 'string' ? parsedCalendar.icsUrl : '',
      syncedMeetings: Array.isArray(parsedCalendar.syncedMeetings) ? parsedCalendar.syncedMeetings : [],
      lastSyncedAt: typeof parsedCalendar.lastSyncedAt === 'string' ? parsedCalendar.lastSyncedAt : null,
    };
  }
} catch {
  // Calendar state starts empty before the first saved meeting or sync.
}
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function oauthConfigured() {
  return Boolean(process.env.YANDEX_CLIENT_ID?.trim() && process.env.YANDEX_CLIENT_SECRET?.trim());
}

async function saveOAuthConfig(clientId, clientSecret) {
  const existing = await readFile(envFile, 'utf8').catch(() => '');
  const retainedLines = existing.split(/\r?\n/).filter((line) => !/^\s*YANDEX_CLIENT_(ID|SECRET)=/.test(line));
  const settings = `YANDEX_CLIENT_ID=${JSON.stringify(clientId)}\nYANDEX_CLIENT_SECRET=${JSON.stringify(clientSecret)}`;
  const content = `${retainedLines.join('\n').trimEnd()}\n${settings}\n`.replace(/^\n/, '');
  await mkdir(dirname(envFile), { recursive: true, mode: 0o700 });
  await writeFile(envFile, content, { mode: 0o600 });
  process.env.YANDEX_CLIENT_ID = clientId;
  process.env.YANDEX_CLIENT_SECRET = clientSecret;
  oauthTokens = null;
  pendingOAuth = null;
  await rm(tokenFile, { force: true });
}

async function exchangeOAuth(parameters) {
  if (!oauthConfigured()) {
    const error = new Error('Укажите YANDEX_CLIENT_ID и YANDEX_CLIENT_SECRET в локальном .env.');
    error.status = 503;
    throw error;
  }
  parameters.set('client_id', process.env.YANDEX_CLIENT_ID);
  parameters.set('client_secret', process.env.YANDEX_CLIENT_SECRET);
  const response = await fetch(oauthTokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: parameters,
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.access_token !== 'string') {
    const error = new Error(data.error_description || data.error || 'Яндекс ID не выдал токен.');
    error.status = response.ok ? 502 : response.status;
    throw error;
  }
  return data;
}

async function saveTokens(data) {
  const expiresIn = Number(data.expires_in) || 3600;
  oauthTokens = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || oauthTokens?.refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
  };
  await mkdir(dirname(tokenFile), { recursive: true, mode: 0o700 });
  await writeFile(tokenFile, JSON.stringify(oauthTokens), { mode: 0o600 });
}

async function saveCalendarState() {
  await mkdir(dirname(calendarFile), { recursive: true, mode: 0o700 });
  await writeFile(calendarFile, JSON.stringify(calendarState, null, 2), { mode: 0o600 });
}

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatLocalTime(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function parseIcsDate(rawValue) {
  const clean = rawValue.trim();
  const dateOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 10, 0, 0);
  }
  const dateTime = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!dateTime) return null;
  const [, year, month, day, hour, minute, second = '00', utc] = dateTime;
  if (utc === 'Z') {
    return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  }
  return new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
}

function unescapeIcsText(text) {
  return text
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsEvents(icsContent) {
  const unfolded = icsContent.replace(/\r?\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
  const meetings = [];
  for (const block of blocks) {
    const body = block.split('END:VEVENT')[0] || '';
    const lines = body.split(/\r?\n/);
    const fields = {};
    for (const line of lines) {
      const separator = line.indexOf(':');
      if (separator <= 0) continue;
      const key = line.slice(0, separator).split(';')[0].toUpperCase();
      const value = line.slice(separator + 1);
      fields[key] = value;
    }
    const start = fields.DTSTART ? parseIcsDate(fields.DTSTART) : null;
    if (!start || Number.isNaN(start.getTime())) continue;
    const end = fields.DTEND ? parseIcsDate(fields.DTEND) : null;
    const rawDuration = end && end > start ? Math.round((end.getTime() - start.getTime()) / 60000) : 60;
    const duration = Math.min(180, Math.max(30, rawDuration));
    const summary = unescapeIcsText(fields.SUMMARY || 'Встреча из Яндекс Календаря');
    const description = unescapeIcsText(`${fields.LOCATION || ''}\n${fields.DESCRIPTION || ''}\n${fields.URL || ''}`);
    const urlMatch = description.match(/https:\/\/telemost\.yandex\.[a-z.]+\/j\/[A-Za-z0-9_-]+/i);
    const uid = unescapeIcsText(fields.UID || `${summary}-${start.toISOString()}`);
    meetings.push({
      id: `ics-${uid}`,
      title: summary,
      date: formatLocalDate(start),
      time: formatLocalTime(start),
      duration,
      joinUrl: urlMatch ? urlMatch[0] : undefined,
      source: 'yandex-calendar',
    });
  }
  return meetings;
}

function validateCalendarSourceUrl(rawUrl) {
  const url = new URL(rawUrl);
  const allowHttpLoopback = process.env.TELEMOST_ALLOW_LOOPBACK_ICS === '1' && url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !allowHttpLoopback) {
    throw new Error('Укажите HTTPS-ссылку экспорта Яндекс Календаря (.ics).');
  }
  return url;
}

async function getAccessToken() {
  if (oauthTokens?.accessToken) {
    if (oauthTokens.expiresAt <= Date.now() + 60000 && oauthTokens.refreshToken) {
      if (!refreshPromise) {
        refreshPromise = exchangeOAuth(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: oauthTokens.refreshToken }))
          .then((data) => saveTokens(data))
          .finally(() => { refreshPromise = null; });
      }
      await refreshPromise;
    }
    return oauthTokens.accessToken;
  }
  const token = process.env.YANDEX_OAUTH_TOKEN?.trim();
  if (token) return token;
  const error = new Error(oauthConfigured() ? 'Войдите через Яндекс ID.' : 'Настройте вход через Яндекс ID в окне подключения.');
  error.status = 503;
  throw error;
}

function redirect(response, location) {
  response.writeHead(302, { Location: location });
  response.end();
}

async function telemostRequest(path, init = {}) {
  const token = await getAccessToken();
  const upstream = await fetch(`${apiRoot}${path}`, {
    ...init,
    headers: { Authorization: `OAuth ${token}`, 'Content-Type': 'application/json', ...init.headers },
    signal: AbortSignal.timeout(15000),
  });
  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    const error = new Error(data.message || data.description || `Телемост вернул ошибку ${upstream.status}.`);
    error.status = upstream.status;
    throw error;
  }
  return data;
}

async function readBody(request, maxBytes = 16384) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > maxBytes) throw new Error('Слишком большой запрос.');
  }
  return body ? JSON.parse(body) : {};
}

function isTrustedMutation(request) {
  const expectedOrigin = `http://${host}:${port}`;
  if (request.headers.origin && request.headers.origin !== expectedOrigin) return false;
  if (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] === 'cross-site') return false;
  return true;
}

async function handleApi(request, response, url) {
  try {
    if (request.method === 'POST' || request.method === 'DELETE') {
      if (!isTrustedMutation(request)) return json(response, 403, { message: 'Запрос разрешён только из приложения.' });
    }
    if (request.method === 'POST' && url.pathname === '/api/yandex/config') {
      if (!request.headers['content-type']?.startsWith('application/json')) return json(response, 415, { message: 'Ожидается JSON-запрос.' });
      const body = await readBody(request);
      const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
      const clientSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
      if (!clientId || !clientSecret || clientId.length > 256 || clientSecret.length > 256 || /[\s\r\n]/.test(clientId) || /[\s\r\n]/.test(clientSecret)) {
        return json(response, 400, { message: 'Проверьте Client ID и Client Secret.' });
      }
      await saveOAuthConfig(clientId, clientSecret);
      return json(response, 200, { oauthConfigured: true });
    }
    if (request.method === 'GET' && url.pathname === '/api/yandex/login') {
      if (!oauthConfigured()) return json(response, 503, { message: 'Укажите YANDEX_CLIENT_ID и YANDEX_CLIENT_SECRET в локальном .env.' });
      const state = randomBytes(32).toString('hex');
      pendingOAuth = { state, expiresAt: Date.now() + 600000 };
      const authorizationUrl = new URL('https://oauth.yandex.ru/authorize');
      authorizationUrl.searchParams.set('response_type', 'code');
      authorizationUrl.searchParams.set('client_id', process.env.YANDEX_CLIENT_ID);
      authorizationUrl.searchParams.set('redirect_uri', redirectUri);
      authorizationUrl.searchParams.set('state', state);
      response.writeHead(302, { Location: authorizationUrl.toString(), 'Cache-Control': 'no-store' });
      return response.end();
    }
    if (request.method === 'GET' && url.pathname === '/api/yandex/callback') {
      const state = url.searchParams.get('state');
      const code = url.searchParams.get('code');
      if (!state || !/^[a-f0-9]{64}$/.test(state) || !pendingOAuth || pendingOAuth.expiresAt < Date.now() || state !== pendingOAuth.state) {
        return json(response, 403, { message: 'Проверка авторизации не пройдена. Начните вход заново.' });
      }
      pendingOAuth = null;
      if (url.searchParams.has('error')) return redirect(response, '/?auth=error');
      if (!code || code.length > 4096) return redirect(response, '/?auth=error');
      try {
        const tokens = await exchangeOAuth(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }));
        await saveTokens(tokens);
        return redirect(response, '/?auth=success');
      } catch {
        return redirect(response, '/?auth=error');
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/yandex/logout') {
      oauthTokens = null;
      await rm(tokenFile, { force: true });
      return json(response, 200, { connected: false });
    }
    if (request.method === 'GET' && url.pathname === '/api/telemost/ping') {
      return json(response, 200, { app: 'telemost-desktop', production, port });
    }
    if (request.method === 'GET' && url.pathname === '/api/telemost/status') {
      if (!oauthTokens?.accessToken && !process.env.YANDEX_OAUTH_TOKEN?.trim()) return json(response, 200, { connected: false, oauthConfigured: oauthConfigured() });
      const user = await telemostRequest('/users/me');
      return json(response, 200, { connected: true, user, oauthConfigured: oauthConfigured() });
    }
    if (request.method === 'GET' && url.pathname === '/api/telemost/chats') {
      const allItems = [];
      let iterationKey = '';
      for (let page = 0; page < 10; page += 1) {
        const query = iterationKey ? `?limit=100&iteration_key=${encodeURIComponent(iterationKey)}` : '?limit=100';
        const batch = await telemostRequest(`/chats${query}`);
        if (Array.isArray(batch.items)) {
          allItems.push(...batch.items);
        }
        if (!batch.iteration_key || !Array.isArray(batch.items) || batch.items.length === 0) break;
        iterationKey = batch.iteration_key;
      }
      return json(response, 200, { items: allItems });
    }
    const messagesMatch = url.pathname.match(/^\/api\/telemost\/chats\/([^/]+)\/messages$/);
    if (request.method === 'GET' && messagesMatch) {
      const chatId = decodeURIComponent(messagesMatch[1]);
      if (!chatId || chatId.length > 512) return json(response, 400, { message: 'Некорректный идентификатор чата.' });
      return json(response, 200, await telemostRequest(`/chats/${encodeURIComponent(chatId)}/messages?limit=100`));
    }
    if (request.method === 'POST' && url.pathname === '/api/telemost/conferences') {
      const body = await readBody(request);
      const waitingRoom = ['PUBLIC', 'ORGANIZATION', 'ADMINS'].includes(body.waiting_room_level) ? body.waiting_room_level : 'PUBLIC';
      const payload = { waiting_room_level: waitingRoom };
      if (body.is_auto_summarization_enabled === true) payload.is_auto_summarization_enabled = true;
      if (body.is_auto_cloud_recording_enabled === true) payload.is_auto_cloud_recording_enabled = true;
      if (Array.isArray(body.cohosts)) {
        const cohosts = body.cohosts
          .filter((item) => item && typeof item.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email.trim()))
          .slice(0, 30)
          .map((item) => ({ email: item.email.trim() }));
        if (cohosts.length > 0) payload.cohosts = cohosts;
      }
      return json(response, 201, await telemostRequest('/conferences', { method: 'POST', body: JSON.stringify(payload) }));
    }
    if (request.method === 'POST' && url.pathname === '/api/telemost/search') {
      const body = await readBody(request);
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if (!query || query.length > 512) return json(response, 400, { message: 'Введите поисковый запрос (до 512 символов).' });
      const [users, messages] = await Promise.all([
        telemostRequest('/users/search', { method: 'POST', body: JSON.stringify({ query, limit: 10 }) }).catch(() => ({ items: [] })),
        telemostRequest('/messages/search', { method: 'POST', body: JSON.stringify({ query, limit: 20 }) }),
      ]);
      return json(response, 200, { users: users.items || [], messages: messages.items || [] });
    }
    if (request.method === 'GET' && url.pathname === '/api/telemost/members') {
      const chatId = url.searchParams.get('chat_id') || '';
      if (!chatId || chatId.length > 512) return json(response, 400, { message: 'Некорректный идентификатор чата.' });
      const allItems = [];
      let iterationKey = '';
      for (let page = 0; page < 5; page += 1) {
        const query = iterationKey ? `?limit=100&iteration_key=${encodeURIComponent(iterationKey)}` : '?limit=100';
        const batch = await telemostRequest(`/chats/${encodeURIComponent(chatId)}/members${query}`);
        if (Array.isArray(batch.items)) allItems.push(...batch.items);
        if (!batch.iteration_key || !Array.isArray(batch.items) || batch.items.length === 0) break;
        iterationKey = batch.iteration_key;
      }
      return json(response, 200, { items: allItems });
    }
    if (request.method === 'GET' && url.pathname === '/api/telemost/thread') {
      const chatId = url.searchParams.get('chat_id') || '';
      const threadId = url.searchParams.get('thread_id') || '';
      if (!chatId || chatId.length > 512 || !/^\d{1,20}$/.test(threadId)) return json(response, 400, { message: 'Некорректный идентификатор треда.' });
      return json(response, 200, await telemostRequest(`/chats/${encodeURIComponent(chatId)}/threads/${threadId}/messages?limit=100`));
    }
    if (request.method === 'GET' && url.pathname === '/api/calendar') {
      return json(response, 200, calendarState);
    }
    if (request.method === 'POST' && url.pathname === '/api/calendar') {
      const body = await readBody(request, 65536);
      if (Array.isArray(body.meetings)) {
        calendarState.meetings = body.meetings
          .filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) && /^\d{2}:\d{2}$/.test(item.time) && typeof item.duration === 'number')
          .slice(0, 500);
      }
      await saveCalendarState();
      return json(response, 200, calendarState);
    }
    if (request.method === 'POST' && url.pathname === '/api/calendar/sync') {
      const body = await readBody(request);
      if (typeof body.icsUrl === 'string') {
        calendarState.icsUrl = body.icsUrl.trim();
      }
      if (!calendarState.icsUrl) {
        calendarState.syncedMeetings = [];
        calendarState.lastSyncedAt = null;
        await saveCalendarState();
        return json(response, 200, calendarState);
      }
      let targetUrl;
      try {
        targetUrl = validateCalendarSourceUrl(calendarState.icsUrl);
      } catch (validationError) {
        return json(response, 400, { message: validationError instanceof Error ? validationError.message : 'Некорректная ссылка календаря.' });
      }
      const upstream = await fetch(targetUrl, {
        headers: { Accept: 'text/calendar, text/plain, */*' },
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok) {
        return json(response, 502, { message: `Не удалось загрузить календарь (${upstream.status}). Проверьте секретную ссылку .ics.` });
      }
      const icsText = await upstream.text();
      if (!icsText.includes('BEGIN:VCALENDAR')) {
        return json(response, 400, { message: 'По указанной ссылке нет данных iCal (.ics).' });
      }
      calendarState.syncedMeetings = parseIcsEvents(icsText);
      calendarState.lastSyncedAt = new Date().toISOString();
      await saveCalendarState();
      return json(response, 200, calendarState);
    }
    return json(response, 404, { message: 'Метод не найден.' });
  } catch (error) {
    const status = error instanceof SyntaxError ? 400 : Number(error.status) || 502;
    return json(response, status, { message: error instanceof Error ? error.message : 'Не удалось связаться с Телемостом.' });
  }
}

const vite = production ? null : await (await import('vite')).createServer({
  root,
  server: { middlewareMode: true },
  appType: 'spa',
});

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${host}:${port}`);
  if (url.pathname.startsWith('/api/')) return handleApi(request, response, url);
  if (vite) return vite.middlewares(request, response, () => json(response, 404, { message: 'Страница не найдена.' }));

  const requestedPath = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(root, 'dist', requestedPath);
  if (!filePath.startsWith(join(root, 'dist'))) return json(response, 403, { message: 'Доступ запрещён.' });
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) filePath = join(root, 'dist', 'index.html');
  response.writeHead(200, { 'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream' });
  createReadStream(filePath).pipe(response);
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Порт ${port} уже занят другим процессом. Освободите его или запустите с --port <номер>.`);
    process.exit(3);
  }
  console.error(error);
  process.exit(1);
});

server.listen(port, host, () => console.log(`Телемост: http://${host}:${port} (${production ? 'production' : 'development'})`));

// Never outlive the desktop wrapper: a killed parent must not leave the port and
// its OAuth session occupied by an orphaned server.
const parentPid = Number(process.env.TELEMOST_PARENT_PID || 0);
if (parentPid) {
  setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      process.exit(0);
    }
  }, 5000).unref();
}

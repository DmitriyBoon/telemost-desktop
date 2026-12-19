import { expect, test } from '@playwright/test';

test('home, instant meeting, chat and call controls', async ({ page }) => {
  await page.goto('/');
  await page.locator('.main-nav').getByRole('button', { name: 'Главная', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Добрый день, Анна' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Синхронизация команды' }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/home-desktop.png', fullPage: true });

  await page.getByRole('button', { name: 'Новая встреча', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Название встречи').fill('Проверка нового интерфейса');
  await page.getByRole('button', { name: 'Начать встречу', exact: true }).click();
  await expect(page.locator('.call-screen')).toBeVisible();
  await expect(page.locator('.call-title strong')).toHaveText('Проверка нового интерфейса');

  await page.getByRole('button', { name: 'Выключить микрофон' }).click();
  await expect(page.getByRole('button', { name: 'Включить микрофон' })).toBeVisible();
  await page.getByRole('button', { name: 'Чат', exact: true }).click();
  await page.getByPlaceholder('Сообщение').fill('Привет, команда!');
  await page.getByRole('button', { name: 'Отправить сообщение' }).click();
  await expect(page.locator('.own-message p')).toHaveText('Привет, команда!');
  await page.getByRole('button', { name: 'Закрыть панель' }).click();
  await page.screenshot({ path: 'artifacts/active-call.png' });
  await page.getByRole('button', { name: 'Завершить встречу' }).click();
  await expect(page.locator('.call-screen')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Встреча завершена');
});

test('scheduled meeting and join by code', async ({ page }) => {
  await page.route('**/api/calendar', (route) => route.fulfill({ json: { meetings: [], icsUrl: '', syncedMeetings: [], lastSyncedAt: null } }));
  await page.goto('/');
  await page.locator('.main-nav').getByRole('button', { name: 'Главная', exact: true }).click();
  await page.getByRole('button', { name: 'Запланировать', exact: true }).click();
  await page.getByLabel('Название встречи').fill('Планирование релиза');
  await page.getByLabel('Дата').fill('2026-12-14');
  await page.getByLabel('Время', { exact: true }).fill('14:00');
  await page.getByRole('button', { name: 'Запланировать', exact: true }).last().click();
  await expect(page.getByRole('status')).toContainText('14 декабря, 14:00');

  await page.getByRole('button', { name: /Войти по коду/ }).click();
  await page.getByLabel('Ссылка или код встречи').fill('telemost.yandex.ru/j/test-room');
  await page.evaluate(() => { window.open = () => null; });
  await page.getByRole('button', { name: 'Подключиться', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('calendar, contacts and search', async ({ page }) => {
  await page.route('**/api/calendar', (route) => route.fulfill({ json: { meetings: [], icsUrl: '', syncedMeetings: [], lastSyncedAt: null } }));
  await page.goto('/');
  await page.locator('.main-nav').getByRole('button', { name: /Календарь/ }).click();
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
  await expect(page.locator('.calendar-event')).toHaveCount(7);
  const currentWeek = await page.locator('.calendar-nav strong').textContent();
  await page.getByRole('button', { name: 'Следующая неделя' }).click();
  await expect(page.locator('.calendar-nav strong')).not.toHaveText(currentWeek!);
  await expect(page.locator('.calendar-event')).toHaveCount(0);
  await page.getByRole('button', { name: 'Предыдущая неделя' }).click();
  await expect(page.locator('.calendar-event')).toHaveCount(7);
  await page.screenshot({ path: 'artifacts/calendar-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/calendar-mobile.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.locator('.main-nav').getByRole('button', { name: 'Контакты', exact: true }).click();
  await expect(page.locator('.contact-card')).toHaveCount(8);
  await page.getByLabel('Найти контакт').fill('Мария');
  await expect(page.locator('.contact-card')).toHaveCount(1);
  await expect(page.locator('.contact-card h2')).toHaveText('Мария Орлова');
  await page.getByLabel('Найти контакт').fill('Несуществующий контакт');
  await expect(page.getByRole('heading', { name: 'Контакты не найдены' })).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить поиск' }).click();
  await expect(page.locator('.contact-card')).toHaveCount(8);

  await page.getByLabel('Поиск встреч, контактов и сообщений').fill('Максим');
  await expect(page.locator('.search-results')).toContainText('Максим Волков');
  await page.locator('.search-results').getByRole('button').filter({ hasText: 'Максим Волков' }).click();
  await expect(page.locator('.call-title strong')).toHaveText('Звонок: Максим Волков');
});

test('persistent chats, unread filters, messages and contact integration', async ({ page }) => {
  await page.goto('/');
  await page.locator('.main-nav').getByRole('button', { name: /Чаты/ }).click();
  await expect(page.getByRole('heading', { name: 'Сообщения', exact: true })).toBeVisible();
  await expect(page.locator('.conversation-item')).toHaveCount(5);
  await expect(page.locator('.conversation-person h2')).toHaveText('Максим Волков');
  await page.screenshot({ path: 'artifacts/chats-desktop.png', animations: 'disabled' });

  await page.getByLabel('Поиск по чатам').fill('Мария');
  await expect(page.locator('.conversation-item')).toHaveCount(1);
  await page.getByRole('button', { name: 'Очистить поиск по чатам' }).click();
  await page.locator('.conversation-filters').getByRole('button', { name: /Непрочитанные/ }).click();
  await expect(page.locator('.conversation-item')).toHaveCount(2);
  await page.locator('.conversation-filters').getByRole('button', { name: 'Все', exact: true }).click();
  await expect(page.locator('.conversation-item')).toHaveCount(5);

  await page.getByRole('textbox', { name: 'Сообщение в чат', exact: true }).fill('До встречи на синхронизации!');
  await page.getByRole('button', { name: 'Отправить сообщение в чат' }).click();
  await expect(page.locator('.direct-message.from-me .message-bubble p').last()).toHaveText('До встречи на синхронизации!');
  await page.locator('.chat-call-button').click();
  await expect(page.locator('.call-title strong')).toHaveText('Звонок: Максим Волков');
  await page.getByRole('button', { name: 'Завершить встречу' }).click();
  await expect(page.locator('.direct-message.from-me .message-bubble p').last()).toHaveText('До встречи на синхронизации!');

  await page.locator('.main-nav').getByRole('button', { name: 'Контакты', exact: true }).click();
  await page.getByRole('button', { name: 'Написать: Елена Морозова' }).click();
  await expect(page.locator('.conversation-person h2')).toHaveText('Елена Морозова');
  await expect(page.locator('.new-conversation-empty')).toBeVisible();
  await page.getByRole('textbox', { name: 'Сообщение в чат', exact: true }).fill('Елена, добрый день!');
  await page.getByRole('button', { name: 'Отправить сообщение в чат' }).click();
  await expect(page.locator('.direct-message.from-me .message-bubble p')).toHaveText('Елена, добрый день!');
  await expect(page.locator('.new-conversation-empty')).toHaveCount(0);
});

test('mobile home and navigation have no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.locator('.main-nav').getByRole('button', { name: 'Главная', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Добрый день, Анна' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/home-mobile.png', fullPage: true });

  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await expect(page.locator('.sidebar')).toHaveClass(/sidebar-open/);
  await page.locator('.main-nav').getByRole('button', { name: 'Контакты', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Контакты', exact: true })).toBeVisible();
  await expect(page.locator('.sidebar')).not.toHaveClass(/sidebar-open/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/contacts-mobile.png', fullPage: true, animations: 'disabled' });

  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.locator('.main-nav').getByRole('button', { name: /Чаты/ }).click();
  await expect(page.getByRole('heading', { name: 'Сообщения', exact: true })).toBeVisible();
  await expect(page.locator('.conversation-sidebar')).toBeVisible();
  await expect(page.locator('.conversation-view')).not.toBeVisible();
  await page.screenshot({ path: 'artifacts/chats-mobile-list.png', animations: 'disabled' });

  await page.locator('.conversation-item').filter({ hasText: 'Максим Волков' }).click();
  await expect(page.locator('.conversation-view')).toBeVisible();
  await expect(page.locator('.conversation-sidebar')).not.toBeVisible();
  await page.getByRole('textbox', { name: 'Сообщение в чат', exact: true }).fill('Проверка мобильного чата');
  await page.getByRole('button', { name: 'Отправить сообщение в чат' }).click();
  await expect(page.locator('.direct-message.from-me .message-bubble p').last()).toHaveText('Проверка мобильного чата');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/chats-mobile-conversation.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Назад к чатам' }).click();
  await expect(page.locator('.conversation-sidebar')).toBeVisible();
  await page.locator('.integration-status').click();
  await expect(page.getByRole('heading', { name: 'Подключение к Телемосту' })).toBeVisible();
  await expect(page.getByText('telemost-api:conferences.create', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/integration-mobile.png', animations: 'disabled' });
});

test('new direct and group chats, replies, deletion and persistence', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Создать чат', exact: true }).click();
  await page.getByLabel('Поиск контакта для чата').fill('Елена');
  await page.locator('.new-chat-contact').filter({ hasText: 'Елена Морозова' }).click();
  await expect(page.locator('.conversation-person h2')).toHaveText('Елена Морозова');
  await page.getByRole('textbox', { name: 'Сообщение в чат', exact: true }).fill('Сообщение сохранится');
  await page.getByRole('button', { name: 'Отправить сообщение в чат' }).click();
  await page.reload();
  await page.locator('.conversation-item').filter({ hasText: 'Елена Морозова' }).click();
  await expect(page.locator('.conversation-person h2')).toHaveText('Елена Морозова');
  await expect(page.locator('.direct-message.from-me .message-bubble p')).toHaveText('Сообщение сохранится');

  await page.getByRole('button', { name: 'Создать чат', exact: true }).click();
  await page.getByRole('button', { name: 'Группа', exact: true }).click();
  await page.getByLabel('Название группы').fill('Новая рабочая группа');
  await page.locator('label.new-chat-contact').filter({ hasText: 'Максим Волков' }).getByRole('checkbox').check();
  await page.locator('label.new-chat-contact').filter({ hasText: 'Мария Орлова' }).getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Создать группу' }).click();
  await expect(page.locator('.conversation-person h2')).toHaveText('Новая рабочая группа');
  await expect(page.getByRole('status')).toContainText('Группа создана');

  await page.locator('.conversation-item').filter({ hasText: 'Максим Волков' }).click();
  await page.getByRole('button', { name: /^Ответить на сообщение: Анна, привет!/ }).click();
  await expect(page.getByRole('textbox', { name: 'Сообщение в чат', exact: true })).toBeFocused();
  await page.getByRole('textbox', { name: 'Сообщение в чат', exact: true }).fill('Ответ с цитатой');
  await page.getByRole('button', { name: 'Отправить сообщение в чат' }).click();
  await expect(page.locator('.message-reply-quote').last()).toContainText('Анна, привет!');
  await page.reload();
  await expect(page.locator('.direct-message.from-me .message-bubble p').last()).toHaveText('Ответ с цитатой');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Удалить сообщение: Ответ с цитатой' }).click();
  await expect(page.locator('.direct-message.from-me .message-bubble p').filter({ hasText: 'Ответ с цитатой' })).toHaveCount(0);
});

test('OAuth setup saves credentials in the app and continues to Yandex sign-in', async ({ page }) => {
  let authorized = false;
  let configured = false;
  await page.route('**/api/telemost/status', (route) => route.fulfill({ json: authorized
    ? { connected: true, oauthConfigured: true, user: { id: 'me', display_name: 'Анна Авторизованная' } }
    : { connected: false, oauthConfigured: configured } }));
  await page.route('**/api/telemost/chats', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/yandex/config', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ clientId: 'test-client', clientSecret: 'test-secret' });
    configured = true;
    await route.fulfill({ json: { oauthConfigured: true } });
  });
  await page.route('**/api/yandex/login', async (route) => {
    expect(configured).toBe(true);
    authorized = true;
    await route.fulfill({ status: 302, headers: { location: '/?auth=success' } });
  });

  await page.goto('/');
  await page.locator('.integration-status').click();
  await page.getByLabel('Client ID', { exact: true }).fill('test-client');
  await page.getByLabel('Client Secret', { exact: true }).fill('test-secret');
  await page.screenshot({ path: 'artifacts/oauth-setup.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Сохранить и войти' }).click();
  await expect(page.locator('.integration-status')).toHaveText('Телемост подключён');
  await expect(page.locator('.profile-copy strong')).toHaveText('Анна Авторизованная');
});

test('OAuth sign-in returns to the connected application without a token in the URL', async ({ page }) => {
  let authorized = false;
  await page.route('**/api/telemost/status', (route) => route.fulfill({ json: authorized
    ? { connected: true, oauthConfigured: true, user: { id: 'me', display_name: 'Анна Авторизованная' } }
    : { connected: false, oauthConfigured: true } }));
  await page.route('**/api/telemost/chats', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/yandex/login', async (route) => {
    authorized = true;
    await route.fulfill({ status: 302, headers: { location: '/?auth=success' } });
  });

  await page.goto('/');
  await page.locator('.integration-status').click();
  await expect(page.getByRole('button', { name: 'Войти через Яндекс ID' })).toBeVisible();
  await page.getByRole('button', { name: 'Изменить ключи' }).click();
  await expect(page.getByLabel('Client ID', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Client Secret', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Позже' }).click();
  await expect(page.getByRole('button', { name: 'Войти через Яндекс ID' })).toBeVisible();
  await page.screenshot({ path: 'artifacts/oauth-sign-in.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Войти через Яндекс ID' }).click();
  await expect(page.locator('.integration-status')).toHaveText('Телемост подключён');
  await expect(page.locator('.profile-copy strong')).toHaveText('Анна Авторизованная');
  expect(page.url()).not.toContain('token');
  expect(page.url()).not.toContain('code');
});

test('real Telemost chats and conference creation', async ({ page }) => {
  let conferenceCreated = false;
  await page.route('**/api/telemost/status', (route) => route.fulfill({ json: { connected: true, user: { id: 'me', display_name: 'Анна Тестовая' } } }));
  await page.route('**/api/telemost/chats', (route) => route.fulfill({ json: { items: [
    { id: '0/0/private', type: 'private', name: 'Иван Петров', is_unread: true },
    { id: '0/0/group', type: 'group', name: 'Команда запуска', is_unread: false, members_count: 4 },
  ] } }));
  await page.route('**/api/telemost/chats/*/messages', (route) => route.fulfill({ json: { items: [
    { id: 2, type: 'text', text: 'Реальное сообщение из Телемоста', created_at: '2026-12-11T12:00:00Z', author: { id: 'ivan', display_name: 'Иван Петров' } },
    { id: 1, type: 'text', text: 'Первое сообщение', created_at: '2026-12-11T11:55:00Z', author: { id: 'me', display_name: 'Анна Тестовая' } },
  ] } }));
  await page.route('**/api/telemost/conferences', async (route) => {
    conferenceCreated = true;
    expect(route.request().postDataJSON()).toEqual({ waiting_room_level: 'PUBLIC' });
    await route.fulfill({ status: 201, json: { id: 'meeting-id', join_url: 'https://telemost.yandex.ru/j/meeting-id' } });
  });

  await page.goto('/');
  await expect(page.locator('.integration-status')).toHaveText('Телемост подключён');
  await expect(page.locator('.conversation-person h2')).toHaveText('Иван Петров');
  await expect(page.locator('.message-bubble p').last()).toHaveText('Реальное сообщение из Телемоста');
  await expect(page.locator('.message-bubble p').first()).toHaveText('Первое сообщение');
  await expect(page.locator('.read-only-note')).toContainText('только читать сообщения');
  await expect(page.getByRole('link', { name: 'Написать в браузере' })).toHaveAttribute('href', 'https://telemost.yandex.ru/');
  await expect(page.getByRole('textbox', { name: 'Сообщение в чат', exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/telemost-connected.png', animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.conversation-item').first().click();
  await expect(page.locator('.conversation-view')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/telemost-connected-mobile.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.locator('.main-nav').getByRole('button', { name: 'Главная', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Добрый день, Анна Тестовая' })).toBeVisible();
  await expect(page.locator('.online-person strong')).toHaveText('Иван Петров');

  await page.locator('.main-nav').getByRole('button', { name: 'Контакты', exact: true }).click();
  await expect(page.locator('.contact-card')).toHaveCount(1);
  await expect(page.locator('.contact-card h2')).toHaveText('Иван Петров');
  await page.getByRole('button', { name: 'Написать: Иван Петров' }).click();
  await expect(page.locator('.conversation-person h2')).toHaveText('Иван Петров');

  await page.getByRole('button', { name: 'Новая встреча', exact: true }).click();
  await page.getByLabel('Название встречи').fill('Реальная встреча');
  await page.getByRole('button', { name: 'Начать встречу', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Встреча создана' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Открыть встречу' })).toHaveAttribute('href', 'https://telemost.yandex.ru/j/meeting-id');
  expect(conferenceCreated).toBe(true);
  await page.screenshot({ path: 'artifacts/meeting-ready-connected.png', animations: 'disabled' });
});

test('scheduled Telemost meeting persists and opens its real link', async ({ page }) => {
  await page.route('**/api/calendar', (route) => route.fulfill({ json: { meetings: [], icsUrl: '', syncedMeetings: [], lastSyncedAt: null } }));
  await page.route('**/api/telemost/status', (route) => route.fulfill({ json: { connected: true, user: { id: 'me', display_name: 'Анна Тестовая' } } }));
  await page.route('**/api/telemost/chats', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/telemost/conferences', (route) => route.fulfill({ status: 201, json: { id: 'scheduled-id', join_url: 'https://telemost.yandex.ru/j/scheduled-id' } }));

  await page.goto('/');
  const today = await page.evaluate(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  });
  await page.getByRole('button', { name: 'Новая встреча', exact: true }).click();
  await page.getByRole('button', { name: 'Запланировать', exact: true }).click();
  await page.getByLabel('Название встречи').fill('Постоянная встреча');
  await page.getByLabel('Дата').fill(today);
  await page.getByLabel('Время', { exact: true }).fill('14:30');
  await page.getByLabel('Продолжительность').selectOption('90');
  await page.getByRole('button', { name: 'Запланировать', exact: true }).last().click();
  await expect(page.getByRole('heading', { name: 'Встреча создана' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();

  await page.locator('.main-nav').getByRole('button', { name: /Календарь/ }).click();
  const meeting = page.getByRole('button', { name: /Постоянная встреча/ });
  await expect(meeting).toContainText('14:30');
  await page.reload();
  await page.locator('.main-nav').getByRole('button', { name: /Календарь/ }).click();
  await expect(meeting).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('telemost-calendar')!).find((item: { title: string }) => item.title === 'Постоянная встреча').duration)).toBe(90);

  await page.evaluate(() => {
    window.open = (url) => {
      localStorage.setItem('opened-meeting', String(url));
      return null;
    };
  });
  await meeting.click();
  expect(await page.evaluate(() => localStorage.getItem('opened-meeting'))).toBe('https://telemost.yandex.ru/j/scheduled-id');
});

test('Yandex Calendar ICS sync and hybrid sign-in without Client ID or Secret', async ({ page }) => {
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  await page.route('**/api/calendar', (route) => route.fulfill({ json: { meetings: [], icsUrl: '', syncedMeetings: [], lastSyncedAt: null } }));
  await page.route('**/api/calendar/sync', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ icsUrl: 'https://calendar.yandex.ru/export/ics.xml?private_token=test' });
    await route.fulfill({
      json: {
        meetings: [],
        icsUrl: 'https://calendar.yandex.ru/export/ics.xml?private_token=test',
        syncedMeetings: [
          {
            id: 'ics-1',
            title: 'Синхронизация из Яндекс Календаря',
            date: todayStr,
            time: '11:00',
            duration: 60,
            joinUrl: 'https://telemost.yandex.ru/j/yandex-calendar-room',
            source: 'yandex-calendar',
          },
        ],
        lastSyncedAt: '2026-12-18T10:00:00.000Z',
      },
    });
  });

  await page.goto('/');
  await page.locator('.integration-status').click();
  await expect(page.getByText('Быстрый вход без Client ID и Secret')).toBeVisible();
  await page.evaluate(() => {
    window.open = (url) => {
      localStorage.setItem('opened-hybrid', String(url));
      return null;
    };
  });
  await page.getByRole('button', { name: /Открыть веб-режим в окне/ }).click();
  expect(await page.evaluate(() => localStorage.getItem('opened-hybrid'))).toBe('https://telemost.yandex.ru/');

  await page.locator('.main-nav').getByRole('button', { name: /Календарь/ }).click();
  await page.getByRole('button', { name: 'Яндекс Календарь' }).click();
  await page.getByLabel('Секретная ссылка iCal (.ics)').fill('https://calendar.yandex.ru/export/ics.xml?private_token=test');
  await page.getByRole('button', { name: 'Синхронизировать' }).click();
  await expect(page.getByRole('button', { name: /Синхронизация из Яндекс Календаря/ })).toBeVisible();
});

test('global search, pinned chats, dark theme and chat members', async ({ page }) => {
  await page.route('**/api/telemost/status', (route) => route.fulfill({ json: { connected: true, user: { id: 'me', display_name: 'Анна Тестовая' } } }));
  await page.route('**/api/telemost/chats', (route) => route.fulfill({ json: { items: [
    { id: '0/0/private', type: 'private', name: 'Иван Петров', is_unread: true },
    { id: '0/0/group', type: 'group', name: 'Команда запуска', is_unread: false },
  ] } }));
  await page.route('**/api/telemost/chats/*/messages', (route) => route.fulfill({ json: { items: [
    { id: 2, type: 'text', text: 'Реальное сообщение из Телемоста', created_at: '2026-12-11T12:00:00Z', author: { id: 'ivan', display_name: 'Иван Петров' } },
    { id: 1, type: 'text', text: 'Первое сообщение', created_at: '2026-12-11T11:55:00Z', author: { id: 'me', display_name: 'Анна Тестовая' } },
  ] } }));
  await page.route('**/api/telemost/search', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ query: 'запуск' });
    await route.fulfill({ json: {
      users: [{ user: { id: 'petr', chat_id: '0/0/petr', display_name: 'Пётр Сидоров', login: 'petr' }, highlights: [{ field: 'display_name', fragments: ['Пётр'] }] }],
      messages: [{ message: { id: 900, type: 'text', text: 'Обсуждаем запуск релиза', created_at: '2026-12-11T12:00:00Z', author: { id: 'ivan', display_name: 'Иван Петров' }, chat: { id: '0/0/group', type: 'group' } }, highlights: [{ field: 'text', fragments: ['запуск'] }] }],
    } });
  });
  await page.route('**/api/telemost/members*', (route) => route.fulfill({ json: { items: [
    { user: { id: 'me', display_name: 'Анна Тестовая' }, role: 'admin' },
    { user: { id: 'ivan', chat_id: '0/0/private', display_name: 'Иван Петров', login: 'ivan' }, role: 'member' },
  ] } }));

  await page.goto('/');
  await expect(page.locator('.integration-status')).toHaveText('Телемост подключён');

  await page.getByRole('button', { name: 'Закрепить чат: Команда запуска', exact: true }).click();
  await expect(page.locator('.conversation-item').first()).toContainText('Команда запуска');
  await page.reload();
  await expect(page.locator('.integration-status')).toHaveText('Телемост подключён');
  await expect(page.locator('.conversation-item').first()).toContainText('Команда запуска');

  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await page.screenshot({ path: 'artifacts/dark-theme.png', animations: 'disabled' });
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();

  await page.getByLabel('Поиск встреч, контактов и сообщений').fill('запуск');
  await expect(page.locator('.search-results')).toContainText('Пётр Сидоров');
  await expect(page.locator('.search-results mark').first()).toBeVisible();
  await expect(page.locator('.search-message')).toContainText('Обсуждаем запуск релиза');
  await page.locator('.search-message').click();
  await expect(page.locator('.conversation-person h2')).toHaveText('Команда запуска');

  await page.getByRole('button', { name: 'Участники чата' }).click();
  await expect(page.getByRole('heading', { name: 'Участники чата' })).toBeVisible();
  await expect(page.locator('.member-row')).toHaveCount(2);
  await expect(page.locator('.role-admin')).toHaveText('Администратор');
  await page.getByRole('button', { name: 'Написать: Иван Петров' }).click();
  await expect(page.locator('.conversation-person h2')).toHaveText('Иван Петров');

  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/dark-theme-mobile.png', fullPage: true, animations: 'disabled' });
});

export type TelemostUser = {
  id: string;
  display_name?: string;
  login?: string;
  avatar_url?: string;
};

export type TelemostChat = {
  id: string;
  type: 'private' | 'group' | 'channel';
  name?: string;
  description?: string;
  is_unread: boolean;
  members_count?: number;
  avatar_url?: string;
};

export type TelemostMessage = {
  id: number;
  type: string;
  text?: string;
  created_at: string;
  edited_at?: string;
  author: TelemostUser;
  chat?: { id: string; type?: string; thread_id?: number };
  thread_id?: number;
  system_event?: { kind?: string; meeting?: { join_url?: string; call_type?: string; duration_seconds?: number } };
  forwarded_messages?: Array<{
    type: string;
    message?: { text?: string; author?: TelemostUser };
  }>;
  attachments?: Array<{ name: string; size?: number; mime_type?: string }>;
};

export type TelemostHighlight = { field: string; fragments: string[] };

export type TelemostUserHit = {
  user: TelemostUser & { chat_id?: string; is_bot?: boolean };
  highlights?: TelemostHighlight[];
};

export type TelemostMessageHit = {
  message: TelemostMessage;
  highlights?: TelemostHighlight[];
};

export type TelemostChatMember = {
  user: TelemostUser & { chat_id?: string; is_bot?: boolean };
  role: 'admin' | 'member' | 'subscriber';
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Не удалось связаться с Телемостом.');
  return data as T;
}

export function getTelemostStatus() {
  return request<{ connected: boolean; user?: TelemostUser; oauthConfigured?: boolean }>('/api/telemost/status');
}

export function logoutTelemost() {
  return request<{ connected: false }>('/api/yandex/logout', { method: 'POST' });
}

export function configureTelemostOAuth(clientId: string, clientSecret: string) {
  return request<{ oauthConfigured: true }>('/api/yandex/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret }),
  });
}

export function getTelemostChats() {
  return request<{ items: TelemostChat[] }>('/api/telemost/chats');
}

export function getTelemostMessages(chatId: string) {
  return request<{ items: TelemostMessage[] }>(`/api/telemost/chats/${encodeURIComponent(chatId)}/messages`);
}

export type CalendarMeetingItem = {
  id: string;
  title: string;
  date: string;
  time: string;
  duration: number;
  joinUrl?: string;
  ownerId?: string;
  source?: 'local' | 'yandex-calendar';
};

export type CalendarStateResponse = {
  meetings: CalendarMeetingItem[];
  icsUrl: string;
  syncedMeetings: CalendarMeetingItem[];
  lastSyncedAt: string | null;
};

export type TelemostMeetingOptions = {
  waitingRoomLevel?: 'PUBLIC' | 'ORGANIZATION' | 'ADMINS';
  autoRecording?: boolean;
  autoSummary?: boolean;
  cohosts?: string[];
};

export function createTelemostMeeting(options: TelemostMeetingOptions = {}) {
  const body: Record<string, unknown> = { waiting_room_level: options.waitingRoomLevel || 'PUBLIC' };
  if (options.autoRecording) body.is_auto_cloud_recording_enabled = true;
  if (options.autoSummary) body.is_auto_summarization_enabled = true;
  if (options.cohosts && options.cohosts.length > 0) body.cohosts = options.cohosts.map((email) => ({ email }));
  return request<{ id: string; join_url: string }>('/api/telemost/conferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function searchTelemost(query: string) {
  return request<{ users: TelemostUserHit[]; messages: TelemostMessageHit[] }>('/api/telemost/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
}

export function getChatMembers(chatId: string) {
  return request<{ items: TelemostChatMember[] }>(`/api/telemost/members?chat_id=${encodeURIComponent(chatId)}`);
}

export function getThreadMessages(chatId: string, threadId: number) {
  return request<{ items: TelemostMessage[] }>(`/api/telemost/thread?chat_id=${encodeURIComponent(chatId)}&thread_id=${threadId}`);
}

export function getCalendarState() {
  return request<CalendarStateResponse>('/api/calendar');
}

export function saveCalendarMeetings(meetings: CalendarMeetingItem[]) {
  return request<CalendarStateResponse>('/api/calendar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meetings }),
  });
}

export function syncYandexCalendar(icsUrl?: string) {
  return request<CalendarStateResponse>('/api/calendar/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(icsUrl !== undefined ? { icsUrl } : {}),
  });
}

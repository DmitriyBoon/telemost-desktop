import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  CalendarDays,
  CalendarPlus,
  Camera,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock,
  Copy,
  CornerUpLeft,
  FileText,
  Globe,
  Headphones,
  History,
  Home,
  Link,
  Lock,
  Menu,
  MessageCircle,
  MessagesSquare,
  Mic,
  MicOff,
  MonitorUp,
  Moon,
  MoreHorizontal,
  Paperclip,
  PhoneOff,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  UserPlus,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import {
  configureTelemostOAuth,
  createTelemostMeeting,
  getCalendarState,
  getChatMembers,
  getTelemostChats,
  getTelemostMessages,
  getTelemostStatus,
  getThreadMessages,
  logoutTelemost,
  saveCalendarMeetings,
  searchTelemost,
  syncYandexCalendar,
  type CalendarMeetingItem,
  type TelemostChat,
  type TelemostChatMember,
  type TelemostMessage,
  type TelemostMessageHit,
  type TelemostUser,
  type TelemostUserHit,
} from './telemost';

type View = 'home' | 'chats' | 'calendar' | 'contacts';
type DesktopBridge = { openExternal(url: string): Promise<void>; showWindow(): Promise<void> };

function getDesktopBridge(): DesktopBridge | null {
  return (window as unknown as { telemostDesktop?: DesktopBridge }).telemostDesktop ?? null;
}

const isDesktopApp = Boolean(getDesktopBridge());
type ModalName = 'new' | 'new-chat' | 'join' | 'settings' | 'help' | 'integration' | 'meeting-ready' | 'calendar-sync' | 'members' | 'thread' | null;
type Person = {
  name: string;
  initials: string;
  color: string;
  role: string;
  status: 'online' | 'busy' | 'offline';
  chatId?: string;
};
type DirectMessage = {
  id: number;
  from: 'me' | 'them';
  text: string;
  time: string;
  sender?: string;
  replyTo?: { text: string; sender: string };
  attachments?: Array<{ name: string; size?: number }>;
  meetingUrl?: string;
  threadId?: number;
};
type Conversation = {
  id: string;
  person: Person;
  unread: number;
  messages: DirectMessage[];
  chatType?: 'private' | 'group' | 'channel';
};
type CalendarMeeting = {
  id: string;
  title: string;
  date: string;
  time: string;
  duration: number;
  joinUrl?: string;
  ownerId?: string;
};

function dateValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function readCalendarMeetings(): CalendarMeeting[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('telemost-calendar') || '[]') as CalendarMeeting[];
    if (Array.isArray(parsed)) return parsed.filter((item) => typeof item.id === 'string' && typeof item.title === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) && /^\d{2}:\d{2}$/.test(item.time) && typeof item.duration === 'number');
  } catch {}
  return [];
}

function readPinnedChats(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('telemost-pins') || '[]') as string[];
    if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === 'string');
  } catch {}
  return [];
}

function formatBytes(size?: number) {
  if (!size || size <= 0) return '';
  if (size < 1024) return `${size} Б`;
  if (size < 1048576) return `${Math.round(size / 1024)} КБ`;
  return `${(size / 1048576).toFixed(1)} МБ`;
}

const avatarPalette = ['#b5c8f5', '#ddd3b4', '#a9d9cb', '#e8b9d7', '#c6bde9'];

function personFromUser(user: { display_name?: string; login?: string; chat_id?: string }, index = 0): Person {
  const name = user.display_name || user.login || 'Пользователь Телемоста';
  const words = name.split(' ').filter(Boolean);
  return {
    name,
    initials: words.slice(0, 2).map((word) => word[0]).join('').toUpperCase() || 'ТМ',
    color: avatarPalette[index % avatarPalette.length],
    role: user.login || 'Яндекс Телемост',
    status: 'online',
    chatId: user.chat_id,
  };
}

function mapTelemostMessages(items: TelemostMessage[], userId?: string): DirectMessage[] {
  return [...items].reverse().flatMap((item) => {
    const attachments = item.attachments?.map((file) => ({ name: file.name, size: file.size }));
    const meetingUrl = item.system_event?.meeting?.join_url;
    const text = item.text || '';
    if (!text && !attachments?.length && !meetingUrl) return [];
    const reply = item.forwarded_messages?.find((forwarded) => forwarded.type === 'reply');
    return [{
      id: item.id,
      from: item.author.id === userId ? 'me' as const : 'them' as const,
      sender: item.author.id === userId ? undefined : item.author.display_name,
      text,
      time: new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date(item.created_at)),
      replyTo: reply?.message?.text ? { text: reply.message.text, sender: reply.message.author?.display_name ?? 'Собеседник' } : undefined,
      attachments: attachments?.length ? attachments : undefined,
      meetingUrl,
      threadId: item.thread_id,
    }];
  });
}

function HighlightedText({ text, fragments }: { text: string; fragments?: string[] }) {
  const terms = (fragments ?? []).filter((fragment) => fragment.trim().length > 0);
  if (terms.length === 0) return <>{text}</>;
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
  const lowered = new Set(terms.map((term) => term.toLowerCase()));
  return <>{parts.map((part, index) => lowered.has(part.toLowerCase()) ? <mark key={index}>{part}</mark> : part)}</>;
}

const currentUser: Person = {
  name: 'Анна Смирнова',
  initials: 'АС',
  color: '#f2c94c',
  role: 'Продуктовый дизайнер',
  status: 'online',
};

const contacts: Person[] = [
  { name: 'Максим Волков', initials: 'МВ', color: '#b5c8f5', role: 'Продакт-менеджер', status: 'online' },
  { name: 'Мария Орлова', initials: 'МО', color: '#e8b9d7', role: 'Исследователь', status: 'online' },
  { name: 'Илья Соколов', initials: 'ИС', color: '#a9d9cb', role: 'Разработчик', status: 'online' },
  { name: 'Софья Белова', initials: 'СБ', color: '#e6c3a5', role: 'Дизайнер', status: 'busy' },
  { name: 'Дмитрий Лебедев', initials: 'ДЛ', color: '#c6bde9', role: 'Аналитик', status: 'online' },
  { name: 'Елена Морозова', initials: 'ЕМ', color: '#b8d6ed', role: 'Редактор', status: 'offline' },
  { name: 'Никита Крылов', initials: 'НК', color: '#e5b7ae', role: 'Разработчик', status: 'offline' },
  { name: 'Ольга Власова', initials: 'ОВ', color: '#c7d8a8', role: 'Маркетолог', status: 'online' },
];

const initialConversations: Conversation[] = [
  {
    id: 'maxim', person: contacts[0], unread: 2,
    messages: [
      { id: 1, from: 'them', text: 'Анна, привет! Посмотрела обновлённые макеты?', time: '10:24' },
      { id: 2, from: 'me', text: 'Привет! Да, новая главная выглядит отлично. Особенно нравится карточка ближайшей встречи.', time: '10:27' },
      { id: 3, from: 'them', text: 'Здорово! Тогда обсудим оставшиеся детали на синхронизации.', time: '10:29' },
      { id: 4, from: 'them', text: 'Я оставил пару небольших комментариев в Фигме.', time: '10:31' },
    ],
  },
  {
    id: 'product-team',
    person: { name: 'Команда продукта', initials: 'КП', color: '#ddd3b4', role: '6 участников', status: 'online' },
    unread: 2,
    messages: [
      { id: 1, from: 'them', sender: 'Мария Орлова', text: 'Доброе утро! Выложила результаты интервью в общую папку.', time: '09:12' },
      { id: 2, from: 'them', sender: 'Илья Соколов', text: 'Спасибо! Посмотрю перед нашей встречей.', time: '09:18' },
      { id: 3, from: 'me', text: 'Я тоже подготовлю короткое резюме к синхронизации.', time: '09:25' },
      { id: 4, from: 'them', sender: 'Софья Белова', text: 'Обновила компоненты для новой дизайн-системы.', time: '11:42' },
    ],
  },
  {
    id: 'maria', person: contacts[1], unread: 1,
    messages: [
      { id: 1, from: 'me', text: 'Мария, как прошли интервью на этой неделе?', time: 'Вчера' },
      { id: 2, from: 'them', text: 'Очень хорошо! Результаты исследования уже готовы.', time: 'Вчера' },
    ],
  },
  {
    id: 'ilya', person: contacts[2], unread: 0,
    messages: [
      { id: 1, from: 'them', text: 'Новая версия уже на тестовом стенде.', time: 'Вчера' },
      { id: 2, from: 'me', text: 'Отлично, спасибо! Созвонимся после обеда?', time: 'Вчера' },
    ],
  },
  {
    id: 'sofya', person: contacts[3], unread: 0,
    messages: [
      { id: 1, from: 'me', text: 'Отправила комментарии по новым иконкам.', time: 'Чт' },
      { id: 2, from: 'them', text: 'Спасибо за обратную связь!', time: 'Чт' },
    ],
  },
];

const initialMeetings = [
  { id: 1, time: '10:00', end: '10:45', title: 'Интервью с продуктовым дизайнером', type: 'Интервью', people: [contacts[1], contacts[0]], done: true },
  { id: 2, time: '12:30', end: '13:15', title: 'Синхронизация команды', type: 'Команда', people: [contacts[0], contacts[1], contacts[2]], done: false },
  { id: 3, time: '15:00', end: '16:00', title: 'Обзор новой дизайн-системы', type: 'Дизайн', people: [contacts[3], contacts[4]], done: false },
];

const weekEvents = [
  { day: 0, start: 11, duration: 1, title: 'Планирование спринта', color: 'blue' },
  { day: 1, start: 14, duration: 1.5, title: 'Исследование', color: 'lilac' },
  { day: 2, start: 10, duration: 1, title: '1:1 с Максимом', color: 'green' },
  { day: 3, start: 13, duration: 2, title: 'Дизайн-критика', color: 'lilac' },
  { day: 4, start: 10, duration: 0.75, title: 'Интервью', color: 'blue' },
  { day: 4, start: 12.5, duration: 0.75, title: 'Синхронизация', color: 'yellow' },
  { day: 4, start: 15, duration: 1, title: 'Дизайн-система', color: 'green' },
];

function Avatar({ person, size = 'medium', showStatus = false }: { person: Person; size?: 'small' | 'medium' | 'large' | 'call'; showStatus?: boolean }) {
  return (
    <span className={`avatar avatar-${size}`} style={{ '--avatar-color': person.color } as CSSProperties} aria-label={person.name}>
      {person.initials}
      {showStatus && <span className={`status-dot status-${person.status}`} />}
    </span>
  );
}

function BrandMark() {
  return (
    <svg className="brand-glyph" viewBox="128 136 320 252" width="25" height="20" aria-hidden="true">
      <g fill="currentColor">
        <path d="M186 158h118c25 0 46 21 46 46v66c0 25-21 46-46 46H186c-25 0-46-21-46-46v-66c0-25 21-46 46-46Z" />
        <path d="m350 214 56-36c10-6 24 1 24 13v102c0 12-14 19-24 13l-56-36v-56Z" />
        <path d="M186 316h96l-50 54c-11 12-30 4-30-12v-28c0-8 6-14 14-14Z" />
      </g>
      <g fill="var(--mark-bg)">
        <circle cx="195" cy="237" r="17" />
        <circle cx="245" cy="237" r="17" />
        <circle cx="295" cy="237" r="17" />
      </g>
      <circle cx="332" cy="176" r="15" fill="#FF5A3C" />
      <circle cx="327" cy="171" r="4.5" fill="#fff" opacity=".85" />
    </svg>
  );
}

function Logo({ inverse = false }: { inverse?: boolean }) {
  return (
    <div className={`logo ${inverse ? 'logo-inverse' : ''}`}>
      <span className="logo-mark"><BrandMark /></span>
      <span>Телемост</span>
    </div>
  );
}

function App() {
  const [view, setView] = useState<View>('chats');
  const [integrationStatus, setIntegrationStatus] = useState<'loading' | 'demo' | 'connected' | 'error'>('loading');
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [oauthEditing, setOauthEditing] = useState(false);
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [oauthClientId, setOauthClientId] = useState('');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [oauthSaving, setOauthSaving] = useState(false);
  const [telemostUser, setTelemostUser] = useState<TelemostUser | null>(null);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [meetingLoading, setMeetingLoading] = useState(false);
  const [meetingUrl, setMeetingUrl] = useState('');
  const [createdMeetingTitle, setCreatedMeetingTitle] = useState('');
  const [modal, setModal] = useState<ModalName>(null);
  const [meetingMode, setMeetingMode] = useState<'now' | 'later'>('now');
  const [meetingName, setMeetingName] = useState('Встреча Анны');
  const [joinCode, setJoinCode] = useState('');
  const [callTitle, setCallTitle] = useState<string | null>(null);
  const [meetingRoom, setMeetingRoom] = useState<{ url: string; title: string } | null>(null);
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [contactQuery, setContactQuery] = useState('');
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    try {
      const saved = localStorage.getItem('telemost-conversations');
      if (saved) {
        const parsed = JSON.parse(saved) as Conversation[];
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((item) => typeof item.id === 'string' && item.person && Array.isArray(item.messages))) return parsed;
      }
    } catch {
      return initialConversations;
    }
    return initialConversations;
  });
  const [activeChatId, setActiveChatId] = useState('maxim');
  const [chatQuery, setChatQuery] = useState('');
  const [chatFilter, setChatFilter] = useState<'all' | 'unread' | 'private' | 'group'>('all');
  const [messageDraft, setMessageDraft] = useState('');
  const [replyingTo, setReplyingTo] = useState<DirectMessage | null>(null);
  const [newChatMode, setNewChatMode] = useState<'direct' | 'group'>('direct');
  const [newChatQuery, setNewChatQuery] = useState('');
  const [groupName, setGroupName] = useState('');
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [mobileConversationOpen, setMobileConversationOpen] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => localStorage.getItem('telemost-theme') === 'dark' ? 'dark' : 'light');
  const [appMode, setAppMode] = useState<'custom' | 'web'>(() => (isDesktopApp && localStorage.getItem('telemost-app-mode') !== 'custom' ? 'web' : 'custom'));
  const [pinnedChats, setPinnedChats] = useState<string[]>(readPinnedChats);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(() => localStorage.getItem('telemost-auto-refresh') !== '0');
  const [messageNotificationsEnabled, setMessageNotificationsEnabled] = useState(() => localStorage.getItem('telemost-message-notifications') !== '0');
  const [remoteSearch, setRemoteSearch] = useState<{ users: TelemostUserHit[]; messages: TelemostMessageHit[] }>({ users: [], messages: [] });
  const [remoteSearchLoading, setRemoteSearchLoading] = useState(false);
  const [notificationLog, setNotificationLog] = useState<Array<{ id: string; title: string; body: string; time: string }>>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [chatMembers, setChatMembers] = useState<TelemostChatMember[]>([]);
  const [membersChatName, setMembersChatName] = useState('');
  const [threadMessages, setThreadMessages] = useState<DirectMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadTitle, setThreadTitle] = useState('');
  const [waitingRoomLevel, setWaitingRoomLevel] = useState<'PUBLIC' | 'ORGANIZATION' | 'ADMINS'>('PUBLIC');
  const [autoRecording, setAutoRecording] = useState(false);
  const [autoSummary, setAutoSummary] = useState(false);
  const [cohostEmails, setCohostEmails] = useState('');
  const serverUnreadRef = useRef<Map<string, boolean>>(new Map());
  const readLocallyRef = useRef<Set<string>>(new Set());
  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;
  const [weekOffset, setWeekOffset] = useState(0);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [calendarMeetings, setCalendarMeetings] = useState<CalendarMeeting[]>(readCalendarMeetings);
  const [syncedCalendarMeetings, setSyncedCalendarMeetings] = useState<CalendarMeetingItem[]>([]);
  const [calendarIcsUrl, setCalendarIcsUrl] = useState('');
  const [calendarLastSyncedAt, setCalendarLastSyncedAt] = useState<string | null>(null);
  const [calendarSyncing, setCalendarSyncing] = useState(false);
  const [calendarServerLoaded, setCalendarServerLoaded] = useState(false);
  const [scheduleDate, setScheduleDate] = useState(() => dateValue(new Date()));
  const [scheduleTime, setScheduleTime] = useState('12:30');
  const [scheduleDuration, setScheduleDuration] = useState(60);
  const notifiedMeetingsRef = useRef<Set<string>>(new Set());
  const searchRef = useRef<HTMLInputElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const activeConversation = conversations.find((conversation) => conversation.id === activeChatId) ?? conversations[0];
  const unreadMessages = conversations.reduce((total, conversation) => total + conversation.unread, 0);
  const visibleConversations = conversations.filter((conversation) => {
    const matchesQuery = `${conversation.person.name} ${conversation.person.role} ${conversation.messages.map((message) => message.text).join(' ')}`.toLowerCase().includes(chatQuery.trim().toLowerCase());
    if (!matchesQuery) return false;
    if (chatFilter === 'unread') return conversation.unread > 0;
    if (chatFilter === 'private') return conversation.chatType === 'private';
    if (chatFilter === 'group') return conversation.chatType === 'group' || conversation.chatType === 'channel';
    return true;
  }).sort((first, second) => Number(pinnedChats.includes(second.id)) - Number(pinnedChats.includes(first.id)));
  const activeContacts = useMemo<Person[]>(() => {
    if (integrationStatus !== 'connected') return contacts;
    const privates = conversations
      .filter((item) => item.chatType === 'private' && item.person.name && item.person.name !== 'Unknown')
      .map((item) => item.person);
    if (privates.length > 0) return privates;
    return conversations.map((item) => item.person);
  }, [integrationStatus, conversations]);
  const newChatContacts = activeContacts.filter((person) => `${person.name} ${person.role}`.toLowerCase().includes(newChatQuery.trim().toLowerCase()));

  useEffect(() => {
    setConversations((items) => items.map((item) => item.id === 'maxim' ? { ...item, unread: 0 } : item));
  }, []);

  useEffect(() => {
    if (integrationStatus !== 'demo') return;
    try {
      localStorage.setItem('telemost-conversations', JSON.stringify(conversations));
    } catch {
      return;
    }
  }, [conversations, integrationStatus]);

  useEffect(() => {
    try {
      localStorage.setItem('telemost-calendar', JSON.stringify(calendarMeetings));
    } catch {}
    if (calendarServerLoaded) {
      void saveCalendarMeetings(calendarMeetings).catch(() => undefined);
    }
  }, [calendarMeetings, calendarServerLoaded]);

  useEffect(() => {
    void (async () => {
      try {
        const state = await getCalendarState();
        if (Array.isArray(state.meetings) && state.meetings.length > 0) {
          setCalendarMeetings((localItems) => {
            const existingIds = new Set(localItems.map((item) => item.id));
            const merged = [...localItems, ...state.meetings.filter((item) => !existingIds.has(item.id))];
            return merged;
          });
        }
        setCalendarIcsUrl(state.icsUrl || '');
        setSyncedCalendarMeetings(state.syncedMeetings || []);
        setCalendarLastSyncedAt(state.lastSyncedAt || null);
      } catch {
        // Offline or static preview still works with localStorage.
      } finally {
        setCalendarServerLoaded(true);
      }
    })();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('telemost-theme', theme); } catch {}
  }, [theme]);

  useEffect(() => {
    try { localStorage.setItem('telemost-app-mode', appMode); } catch {}
  }, [appMode]);

  useEffect(() => {
    try { localStorage.setItem('telemost-pins', JSON.stringify(pinnedChats)); } catch {}
  }, [pinnedChats]);

  useEffect(() => {
    try { localStorage.setItem('telemost-auto-refresh', autoRefreshEnabled ? '1' : '0'); } catch {}
  }, [autoRefreshEnabled]);

  useEffect(() => {
    try { localStorage.setItem('telemost-message-notifications', messageNotificationsEnabled ? '1' : '0'); } catch {}
  }, [messageNotificationsEnabled]);

  useEffect(() => {
    const normalized = query.trim();
    if (integrationStatus !== 'connected' || normalized.length < 2) {
      setRemoteSearch({ users: [], messages: [] });
      setRemoteSearchLoading(false);
      return;
    }
    setRemoteSearchLoading(true);
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const result = await searchTelemost(normalized);
        if (!cancelled) setRemoteSearch(result);
      } catch {
        if (!cancelled) setRemoteSearch({ users: [], messages: [] });
      } finally {
        if (!cancelled) setRemoteSearchLoading(false);
      }
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, integrationStatus]);

  useEffect(() => {
    if (integrationStatus !== 'connected' || !autoRefreshEnabled) return;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await getTelemostChats();
        const previous = serverUnreadRef.current;
        const freshlyUnread = result.items.filter((chat) => chat.is_unread && previous.get(chat.id) === false);
        serverUnreadRef.current = new Map(result.items.map((chat) => [chat.id, chat.is_unread]));
        for (const chat of freshlyUnread) readLocallyRef.current.delete(chat.id);
        setConversations((items) => items.map((item) => {
          const isUnread = serverUnreadRef.current.get(item.id);
          if (isUnread === undefined || item.id === activeChatIdRef.current) return item;
          if (!isUnread) return item.unread === 0 ? item : { ...item, unread: 0 };
          if (readLocallyRef.current.has(item.id) || item.unread > 0) return item;
          return { ...item, unread: 1 };
        }));
        const activeFresh = freshlyUnread.find((chat) => chat.id === activeChatIdRef.current);
        if (activeFresh) void loadConversationMessages(activeFresh.id);
        if (messageNotificationsEnabled) {
          for (const chat of freshlyUnread.slice(0, 3)) {
            const title = chat.name || 'Чат без названия';
            const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date());
            setNotificationLog((items) => [{ id: `${chat.id}-${Date.now()}`, title: 'Новое сообщение', body: title, time }, ...items].slice(0, 12));
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              const notification = new Notification(`Новое сообщение · ${title}`, { body: 'Откройте чат в приложении Телемост', tag: `telemost-chat-${chat.id}` });
              notification.onclick = () => {
                void getDesktopBridge()?.showWindow();
                window.focus();
                setView('chats');
                selectConversation(chat.id);
              };
            }
          }
        }
      } catch {
        // Network hiccup: the next tick will retry.
      } finally {
        busy = false;
      }
    };
    const interval = window.setInterval(() => void poll(), 30000);
    return () => window.clearInterval(interval);
  }, [integrationStatus, autoRefreshEnabled, messageNotificationsEnabled, telemostUser?.id]);

  async function loadConversationMessages(chatId: string, userId = telemostUser?.id) {
    if (!userId) return;
    try {
      const result = await getTelemostMessages(chatId);
      const messages = mapTelemostMessages(result.items, userId);
      setConversations((items) => items.map((item) => item.id === chatId ? { ...item, messages } : item));
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Не удалось загрузить сообщения.');
    }
  }

  async function connectTelemost() {
    setIntegrationStatus('loading');
    setChatsLoading(true);
    try {
      const status = await getTelemostStatus();
      setOauthConfigured(Boolean(status.oauthConfigured));
      if (!status.connected || !status.user) {
        setIntegrationStatus('demo');
        return;
      }
      setTelemostUser(status.user);
      const result = await getTelemostChats();
      const items: Conversation[] = result.items.map((chat: TelemostChat, index) => {
        const name = chat.name || 'Чат без названия';
        const words = name.split(' ').filter(Boolean);
        const role =
          chat.type === 'private'
            ? 'Личный чат · Яндекс Телемост'
            : chat.type === 'channel'
              ? chat.description?.trim() || 'Канал'
              : chat.members_count
                ? `${chat.members_count} участников`
                : chat.description?.trim() || 'Рабочая группа';
        return {
          id: chat.id,
          chatType: chat.type,
          person: {
            name,
            initials: words.slice(0, 2).map((word) => word[0]).join('').toUpperCase() || 'ТМ',
            color: ['#b5c8f5', '#ddd3b4', '#a9d9cb', '#e8b9d7', '#c6bde9'][index % 5],
            role,
            status: chat.type === 'private' ? 'online' : 'offline',
            chatId: chat.id,
          },
          unread: chat.is_unread ? 1 : 0,
          messages: [],
        };
      });
      setConversations(items);
      serverUnreadRef.current = new Map(result.items.map((chat) => [chat.id, chat.is_unread]));
      readLocallyRef.current = new Set();
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void Promise.resolve(Notification.requestPermission()).catch(() => undefined);
      }
      setActiveChatId(items[0]?.id ?? '');
      setMobileConversationOpen(false);
      setIntegrationStatus('connected');
      if (items[0]) await loadConversationMessages(items[0].id, status.user.id);
    } catch (error) {
      setIntegrationStatus('error');
      setToast(error instanceof Error ? error.message : 'Не удалось подключить Телемост.');
    } finally {
      setChatsLoading(false);
    }
  }

  useEffect(() => {
    if (!oauthWaiting) return;
    const interval = window.setInterval(async () => {
      try {
        const status = await getTelemostStatus();
        if (!status.connected) return;
        window.clearInterval(interval);
        setOauthWaiting(false);
        setModal(null);
        setToast('Яндекс ID подключён');
        await connectTelemost();
      } catch {}
    }, 2000);
    const timeout = window.setTimeout(() => setOauthWaiting(false), 600000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [oauthWaiting]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const authResult = url.searchParams.get('auth');
    if (authResult) {
      if (authResult === 'error') {
        setToast('Авторизация не завершена. Попробуйте войти ещё раз.');
        setModal('integration');
      } else {
        setToast('Яндекс ID подключён');
      }
      url.searchParams.delete('auth');
      window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    }
    void connectTelemost();
  }, []);

  async function signOut() {
    try {
      await logoutTelemost();
      window.location.reload();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Не удалось выйти из аккаунта.');
    }
  }

  function startTelemostSignIn() {
    setOauthWaiting(true);
    window.location.assign('/api/yandex/login');
  }

  async function saveOAuthSettings(event: FormEvent) {
    event.preventDefault();
    setOauthSaving(true);
    try {
      await configureTelemostOAuth(oauthClientId.trim(), oauthClientSecret.trim());
      setOauthClientSecret('');
      setOauthConfigured(true);
      setOauthEditing(false);
      setIntegrationStatus('demo');
      startTelemostSignIn();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Не удалось сохранить настройки входа.');
    } finally {
      setOauthSaving(false);
    }
  }

  useEffect(() => {
    const list = messageListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [activeChatId, activeConversation?.messages.length, view]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModal(null);
        setSearchOpen(false);
        setNotificationsOpen(false);
        setMobileOpen(false);
      }
      if (event.key === '/' && !callTitle && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [callTitle]);

  const filteredContacts = activeContacts.filter((person) =>
    `${person.name} ${person.role}`.toLowerCase().includes(contactQuery.trim().toLowerCase()),
  ).sort((first, second) => Number(pinnedChats.includes(second.chatId ?? second.name)) - Number(pinnedChats.includes(first.chatId ?? first.name)));

  const monthLabel = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(calendarMonth);
  const monthDays = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const leading = (new Date(year, month, 1).getDay() + 6) % 7;
    const total = new Date(year, month + 1, 0).getDate();
    const days: (number | null)[] = Array.from({ length: leading }, () => null);
    for (let day = 1; day <= total; day += 1) days.push(day);
    return days;
  }, [calendarMonth]);

  const today = new Date();
  const todayValue = dateValue(today);
  const currentMonday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7);
  const weekDates = Array.from({ length: 7 }, (_, index) => new Date(currentMonday.getFullYear(), currentMonday.getMonth(), currentMonday.getDate() + weekOffset * 7 + index));
  const weekStart = weekDates[0];
  const weekEnd = weekDates[6];
  const sameMonth = weekStart.getMonth() === weekEnd.getMonth() && weekStart.getFullYear() === weekEnd.getFullYear();
  const weekRange = sameMonth
    ? `${weekStart.getDate()}–${new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(weekEnd).replace(' г.', '')}`
    : `${new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(weekStart)} — ${new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(weekEnd).replace(' г.', '')}`;
  const accountCalendarMeetings = calendarMeetings.filter((meeting) => integrationStatus === 'connected' ? meeting.ownerId === telemostUser?.id : !meeting.ownerId);
  const allUserMeetings = useMemo(
    () =>
      [...accountCalendarMeetings, ...syncedCalendarMeetings].sort((first, second) =>
        `${first.date}T${first.time}`.localeCompare(`${second.date}T${second.time}`),
      ),
    [accountCalendarMeetings, syncedCalendarMeetings],
  );
  const searchResults = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return [];
    const people = activeContacts.filter((person) => `${person.name} ${person.role}`.toLowerCase().includes(normalized)).slice(0, 8);
    const meetings =
      integrationStatus === 'connected' || allUserMeetings.length > 0
        ? allUserMeetings
            .filter((meeting) => meeting.title.toLowerCase().includes(normalized))
            .slice(0, 6)
            .map((meeting) => ({ id: meeting.id, title: meeting.title, time: `${meeting.date} · ${meeting.time}`, joinUrl: meeting.joinUrl }))
        : initialMeetings
            .filter((meeting) => meeting.title.toLowerCase().includes(normalized))
            .map((meeting) => ({ id: String(meeting.id), title: meeting.title, time: meeting.time, joinUrl: undefined }));
    return { people, meetings };
  }, [query, activeContacts, integrationStatus, allUserMeetings]);
  const scheduledEvents = allUserMeetings.flatMap((meeting) => {
    const day = weekDates.findIndex((date) => dateValue(date) === meeting.date);
    if (day < 0) return [];
    const [hours, minutes] = meeting.time.split(':').map(Number);
    const clampedStart = Math.min(17.5, Math.max(9, hours + minutes / 60));
    const maxDurationHours = Math.max(0.5, Math.min(meeting.duration / 60, 18 - clampedStart));
    return [{
      id: meeting.id,
      day,
      start: clampedStart,
      duration: maxDurationHours,
      title: meeting.title,
      joinUrl: meeting.joinUrl,
      color: meeting.joinUrl ? 'yellow' : 'green',
      isLocal: !meeting.id.startsWith('ics-'),
    }];
  });
  const calendarEvents = [
    ...(integrationStatus !== 'connected' && syncedCalendarMeetings.length === 0 && weekOffset === 0 ? weekEvents.map((event) => ({ ...event, id: `demo-${event.title}`, joinUrl: undefined, isLocal: false })) : []),
    ...scheduledEvents,
  ];

  useEffect(() => {
    if (!notificationsEnabled || typeof Notification === 'undefined') return;
    const checkUpcomingMeetings = () => {
      const now = new Date();
      const currentDay = dateValue(now);
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      for (const meeting of allUserMeetings) {
        if (meeting.date !== currentDay || notifiedMeetingsRef.current.has(meeting.id)) continue;
        const [hours, minutes] = meeting.time.split(':').map(Number);
        const diff = hours * 60 + minutes - nowMinutes;
        if (diff >= 0 && diff <= 10) {
          notifiedMeetingsRef.current.add(meeting.id);
          setToast(`Напоминание: «${meeting.title}» в ${meeting.time}`);
          if (Notification.permission === 'granted') {
            const reminder = new Notification(`Скоро встреча: ${meeting.title}`, {
              body: `Начало в ${meeting.time}${meeting.joinUrl ? ' · Нажмите, чтобы подключиться' : ''}`,
            });
            reminder.onclick = () => {
              void getDesktopBridge()?.showWindow();
              window.focus();
              setView('calendar');
            };
          }
        }
      }
    };
    checkUpcomingMeetings();
    const timer = window.setInterval(checkUpcomingMeetings, 30000);
    return () => window.clearInterval(timer);
  }, [notificationsEnabled, allUserMeetings]);

  function navigate(nextView: View) {
    setView(nextView);
    setMobileOpen(false);
    setNotificationsOpen(false);
    if (nextView === 'chats') {
      setMobileConversationOpen(false);
      setConversations((items) => items.map((item) => item.id === activeChatId ? { ...item, unread: 0 } : item));
    }
  }

  function selectConversation(id: string) {
    setActiveChatId(id);
    setMobileConversationOpen(true);
    setReplyingTo(null);
    readLocallyRef.current.add(id);
    setConversations((items) => items.map((item) => item.id === id ? { ...item, unread: 0 } : item));
    if (integrationStatus === 'connected') void loadConversationMessages(id);
  }

  function openChatForPerson(person: Person) {
    const existing = conversations.find((conversation) => conversation.id === person.chatId || conversation.person.name === person.name);
    const id = existing?.id ?? person.chatId ?? person.name;
    if (!existing) {
      setConversations((items) => [...items, { id, person, unread: 0, messages: [] }]);
    }
    setActiveChatId(id);
    setView('chats');
    setModal(null);
    setReplyingTo(null);
    setChatQuery('');
    setChatFilter('all');
    setMobileConversationOpen(true);
    readLocallyRef.current.add(id);
    setConversations((items) => items.map((item) => item.id === id ? { ...item, unread: 0 } : item));
    if (integrationStatus === 'connected') void loadConversationMessages(id);
  }

  function togglePin(id: string, name: string) {
    const pinned = pinnedChats.includes(id);
    setPinnedChats((pins) => pinned ? pins.filter((pin) => pin !== id) : [...pins, id]);
    setToast(pinned ? `«${name}» откреплён` : `«${name}» закреплён вверху списка`);
  }

  async function openMembers(conversation: Conversation) {
    setMembersChatName(conversation.person.name);
    setChatMembers([]);
    setMembersLoading(true);
    setModal('members');
    try {
      const result = await getChatMembers(conversation.id);
      setChatMembers(result.items);
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Не удалось загрузить участников чата.');
    } finally {
      setMembersLoading(false);
    }
  }

  async function openThread(message: DirectMessage, chatId: string) {
    if (!message.threadId) return;
    setThreadTitle(message.text ? message.text.slice(0, 80) : 'Обсуждение');
    setThreadMessages([]);
    setThreadLoading(true);
    setModal('thread');
    try {
      const result = await getThreadMessages(chatId, message.threadId);
      setThreadMessages(mapTelemostMessages(result.items, telemostUser?.id));
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Не удалось загрузить тред.');
    } finally {
      setThreadLoading(false);
    }
  }

  function openSearchMessage(hit: TelemostMessageHit) {
    const chatId = hit.message.chat?.id;
    if (!chatId) return;
    setSearchOpen(false);
    setQuery('');
    const existing = conversations.find((conversation) => conversation.id === chatId);
    if (existing) {
      navigate('chats');
      selectConversation(chatId);
      setMobileConversationOpen(true);
    } else {
      openChatForPerson(personFromUser({ display_name: hit.message.author.display_name, chat_id: chatId }));
    }
  }

  function meetingOptions() {
    const cohosts = cohostEmails.split(/[,;\s]+/).map((email) => email.trim()).filter(Boolean);
    return { waitingRoomLevel, autoRecording, autoSummary, cohosts };
  }

  function deleteCalendarMeeting(meetingId: string) {
    setCalendarMeetings((items) => items.filter((item) => item.id !== meetingId));
    setToast('Встреча удалена из расписания');
  }

  function sendChatMessage(event: FormEvent) {
    event.preventDefault();
    const text = messageDraft.trim();
    if (!text || !activeConversation || integrationStatus === 'connected') return;
    const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date());
    const replyTo = replyingTo ? {
      text: replyingTo.text,
      sender: replyingTo.from === 'me' ? 'Вы' : replyingTo.sender ?? activeConversation.person.name,
    } : undefined;
    setConversations((items) => items.map((item) => item.id === activeConversation.id
      ? { ...item, messages: [...item.messages, { id: Date.now(), from: 'me', text, time, replyTo }] }
      : item));
    setMessageDraft('');
    setReplyingTo(null);
  }

  function deleteMessage(id: number) {
    if (!activeConversation || !window.confirm('Удалить это сообщение?')) return;
    setConversations((items) => items.map((item) => item.id === activeConversation.id
      ? { ...item, messages: item.messages.filter((message) => message.id !== id) }
      : item));
    if (replyingTo?.id === id) setReplyingTo(null);
  }

  function startReply(message: DirectMessage) {
    setReplyingTo(message);
    composerRef.current?.focus();
  }

  function createGroupChat(event: FormEvent) {
    event.preventDefault();
    if (!groupName.trim() || selectedParticipants.length < 2) return;
    const id = `group-${Date.now()}`;
    const conversation: Conversation = {
      id,
      person: { name: groupName.trim(), initials: 'НГ', color: '#ddd3b4', role: `${selectedParticipants.length + 1} участников`, status: 'online' },
      unread: 0,
      messages: [],
    };
    setConversations((items) => [conversation, ...items]);
    setActiveChatId(id);
    setView('chats');
    setMobileConversationOpen(true);
    setModal(null);
    setToast('Группа создана');
  }

  function startNewChat() {
    setNewChatMode('direct');
    setNewChatQuery('');
    setGroupName('');
    setSelectedParticipants([]);
    setModal('new-chat');
  }

  function openNewMeeting(mode: 'now' | 'later' = 'now') {
    setMeetingMode(mode);
    setMeetingName(mode === 'now' ? 'Встреча Анны' : '');
    setModal('new');
  }

  async function startCall(title: string) {
    setModal(null);
    setSearchOpen(false);
    setQuery('');
    if (integrationStatus === 'connected') {
      setMeetingLoading(true);
      try {
        const meeting = await createTelemostMeeting(meetingOptions());
        setCreatedMeetingTitle(title || 'Встреча в Телемосте');
        setMeetingUrl(meeting.join_url);
        setModal('meeting-ready');
      } catch (error) {
        setToast(error instanceof Error ? error.message : 'Не удалось создать встречу.');
      } finally {
        setMeetingLoading(false);
      }
      return;
    }
    setCallTitle(title || 'Встреча Анны');
  }

  function joinInApp(rawUrl: string, title: string) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'telemost.yandex.ru' || !url.pathname.startsWith('/j/')) throw new Error();
      setModal(null);
      setSearchOpen(false);
      setQuery('');
      setMeetingRoom({ url: url.toString(), title });
      return true;
    } catch {
      setToast('Ссылка на встречу повреждена. Создайте встречу заново.');
      return false;
    }
  }

  function openInBrowser(rawUrl: string) {
    const bridge = getDesktopBridge();
    if (bridge) void bridge.openExternal(rawUrl);
    else window.open(rawUrl, '_blank', 'noopener,noreferrer');
  }

  function openScheduledMeeting(joinUrl: string | undefined, title: string) {
    if (!joinUrl) {
      void startCall(title);
      return;
    }
    try {
      const url = new URL(joinUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'telemost.yandex.ru' || !url.pathname.startsWith('/j/')) throw new Error();
      if (isDesktopApp) joinInApp(url.toString(), title);
      else window.open(url.toString(), '_blank', 'noopener,noreferrer');
    } catch {
      setToast('Ссылка на встречу повреждена. Создайте встречу заново.');
    }
  }

  function joinMeeting(event: FormEvent) {
    event.preventDefault();
    try {
      const value = joinCode.trim();
      const url = new URL(value.startsWith('https://') ? value : `https://${value}`);
      if (url.protocol !== 'https:' || url.hostname !== 'telemost.yandex.ru' || !url.pathname.startsWith('/j/')) throw new Error();
      if (isDesktopApp) {
        joinInApp(url.toString(), 'Встреча в Телемосте');
      } else {
        window.open(url.toString(), '_blank', 'noopener,noreferrer');
        setModal(null);
      }
    } catch {
      setToast('Введите ссылку на встречу telemost.yandex.ru');
    }
  }

  async function scheduleMeeting(event: FormEvent) {
    event.preventDefault();
    const [hours, minutes] = scheduleTime.split(':').map(Number);
    const start = hours + minutes / 60;
    if (start < 9 || start + scheduleDuration / 60 > 18) {
      setToast('Встреча должна проходить с 09:00 до 18:00');
      return;
    }
    const date = new Date(`${scheduleDate}T12:00:00`);
    const formatted = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(date);
    if (integrationStatus === 'connected') {
      setMeetingLoading(true);
      try {
        const meeting = await createTelemostMeeting(meetingOptions());
        const title = meetingName.trim() || 'Запланированная встреча';
        setCalendarMeetings((items) => [...items, { id: crypto.randomUUID(), title, date: scheduleDate, time: scheduleTime, duration: scheduleDuration, joinUrl: meeting.join_url, ownerId: telemostUser?.id }]);
        setCreatedMeetingTitle(`${title} · ${formatted}, ${scheduleTime}`);
        setMeetingUrl(meeting.join_url);
        setModal('meeting-ready');
      } catch (error) {
        setToast(error instanceof Error ? error.message : 'Не удалось создать встречу.');
      } finally {
        setMeetingLoading(false);
      }
      return;
    }
    setCalendarMeetings((items) => [...items, { id: crypto.randomUUID(), title: meetingName.trim() || 'Запланированная встреча', date: scheduleDate, time: scheduleTime, duration: scheduleDuration }]);
    setModal(null);
    setToast(`Встреча запланирована на ${formatted}, ${scheduleTime}`);
  }

  function copyMeetingLink(url = 'https://telemost.yandex.ru/j/anna-team-sync') {
    navigator.clipboard?.writeText(url).catch(() => undefined);
    setToast('Ссылка на встречу скопирована');
  }

  function openEmbeddedTelemost(url = 'https://telemost.yandex.ru/') {
    window.open(url, '_blank', 'noopener,noreferrer');
    setModal(null);
  }

  async function handleSyncYandexCalendar(event: FormEvent) {
    event.preventDefault();
    setCalendarSyncing(true);
    try {
      const state = await syncYandexCalendar(calendarIcsUrl.trim());
      setSyncedCalendarMeetings(state.syncedMeetings || []);
      setCalendarLastSyncedAt(state.lastSyncedAt || null);
      setModal(null);
      setToast(
        state.icsUrl
          ? `Яндекс Календарь синхронизирован (${state.syncedMeetings.length} встреч)`
          : 'Синхронизация Яндекс Календаря отключена',
      );
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Не удалось синхронизировать Яндекс Календарь.');
    } finally {
      setCalendarSyncing(false);
    }
  }

  const todayFormatted = useMemo(() => {
    const formatted = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(today);
    return formatted.charAt(0).toUpperCase() + formatted.slice(1);
  }, [todayValue]);

  const upcomingUserMeetings = useMemo(
    () => allUserMeetings.filter((meeting) => meeting.date >= todayValue),
    [allUserMeetings, todayValue],
  );
  const nextUserMeeting = upcomingUserMeetings[0] ?? allUserMeetings[0] ?? null;
  const isLiveHome = integrationStatus === 'connected' || syncedCalendarMeetings.length > 0;

  function formatEndTime(startTime: string, durationMinutes: number) {
    const [hours, minutes] = startTime.split(':').map(Number);
    const total = hours * 60 + minutes + durationMinutes;
    const endHours = Math.floor(total / 60) % 24;
    const endMinutes = total % 60;
    return `${String(endHours).padStart(2, '0')}:${String(endMinutes).padStart(2, '0')}`;
  }

  const pageTitles: Record<View, { title: string; subtitle: string }> = {
    home: {
      title: `Добрый день, ${integrationStatus === 'connected' && telemostUser?.display_name ? telemostUser.display_name : 'Анна'}`,
      subtitle: 'Ваши встречи, календарь и рабочие чаты — в одном месте',
    },
    chats: { title: 'Чаты', subtitle: 'Все важные обсуждения — рядом с вашими встречами' },
    calendar: { title: 'Календарь', subtitle: 'Планируйте встречи и управляйте своим временем' },
    contacts: { title: 'Контакты', subtitle: 'Ваша команда всегда на связи' },
  };

  if (isDesktopApp && appMode === 'web') {
    return (
      <>
        <WebShell onCustom={() => setAppMode('custom')} onNotify={setToast} />
        {toast && <div className="toast" role="status"><CheckCircle2 size={19} />{toast}</div>}
      </>
    );
  }

  return (
    <div className="app-shell">
      {mobileOpen && <button className="sidebar-backdrop" aria-label="Закрыть меню" onClick={() => setMobileOpen(false)} />}
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-top">
          <Logo />
          <button className="mobile-close icon-button" aria-label="Закрыть меню" onClick={() => setMobileOpen(false)}><X size={20} /></button>
        </div>

        <button className="primary-button sidebar-create" onClick={() => openNewMeeting()}>
          <Plus size={20} />
          Новая встреча
        </button>

        <nav className="main-nav" aria-label="Основная навигация">
          <button className={view === 'chats' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('chats')}>
            <MessageCircle size={19} /><span>Чаты</span>{unreadMessages > 0 && <span className="nav-count unread-count">{unreadMessages}</span>}
          </button>
          <button className={view === 'home' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('home')}>
            <Home size={19} /><span>Главная</span>
          </button>
          <button className={view === 'calendar' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('calendar')}>
            <CalendarDays size={19} /><span>Календарь</span><span className="nav-count">{isLiveHome ? allUserMeetings.length : 3}</span>
          </button>
          <button className={view === 'contacts' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('contacts')}>
            <Users size={19} /><span>Контакты</span>
          </button>
        </nav>

        <div className="recent-section">
          <div className="sidebar-label"><History size={14} /> {integrationStatus === 'connected' ? 'Недавние чаты' : 'Недавние встречи'}</div>
          {integrationStatus === 'connected' && conversations.length > 0 ? (
            [...conversations].sort((first, second) => Number(pinnedChats.includes(second.id)) - Number(pinnedChats.includes(first.id))).slice(0, 3).map((item, idx) => (
              <button className="recent-item" key={item.id} onClick={() => { navigate('chats'); selectConversation(item.id); }}>
                <span className={`recent-marker marker-${['lilac', 'green', 'blue'][idx % 3]}`} />
                {item.person.name}
              </button>
            ))
          ) : (
            <>
              <button className="recent-item" onClick={() => startCall('Дизайн-критика')}><span className="recent-marker marker-lilac" />Дизайн-критика</button>
              <button className="recent-item" onClick={() => startCall('Планирование спринта')}><span className="recent-marker marker-green" />Планирование спринта</button>
              <button className="recent-item" onClick={() => startCall('Интервью с Марией')}><span className="recent-marker marker-blue" />Интервью с Марией</button>
            </>
          )}
        </div>

        <div className="sidebar-bottom">
          <button className="nav-item" onClick={() => setModal('help')}><CircleHelp size={19} /><span>Помощь</span></button>
          <button className="nav-item" onClick={() => setModal('settings')}><Settings size={19} /><span>Настройки</span></button>
          <button className="profile-card" onClick={() => setModal('settings')}>
            <Avatar person={currentUser} showStatus />
            <span className="profile-copy"><strong>{telemostUser?.display_name ?? 'Анна Смирнова'}</strong><small>{integrationStatus === 'connected' ? 'Яндекс ID подключён' : 'Демо-профиль'}</small></span>
            <MoreHorizontal size={18} />
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="mobile-menu icon-button" aria-label="Открыть меню" onClick={() => setMobileOpen(true)}><Menu size={22} /></button>
          <div className="mobile-logo"><Logo /></div>
          <div className="search-wrap" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false);
          }}>
            <Search className="search-icon" size={19} />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }}
              onFocus={() => setSearchOpen(true)}
              placeholder="Поиск встреч, контактов и сообщений"
              aria-label="Поиск встреч, контактов и сообщений"
            />
            {query ? <button className="search-clear" aria-label="Очистить поиск" onClick={() => setQuery('')}><X size={16} /></button> : <kbd>/</kbd>}
            {searchOpen && query && (
              <div className="search-results">
                {remoteSearchLoading && <div className="search-loading"><RefreshCw size={15} className="spin-icon" />Ищем в сообщениях и людях Телемоста…</div>}
                {!Array.isArray(searchResults) && searchResults.people.length === 0 && searchResults.meetings.length === 0 && remoteSearch.users.length === 0 && remoteSearch.messages.length === 0 && !remoteSearchLoading && (
                  <div className="search-empty"><Search size={24} /><span>Ничего не найдено</span></div>
                )}
                {!Array.isArray(searchResults) && searchResults.meetings.length > 0 && (
                  <div className="search-group"><span className="search-group-title">Встречи</span>
                    {searchResults.meetings.map((meeting) => <button key={meeting.id} onClick={() => openScheduledMeeting(meeting.joinUrl, meeting.title)}><CalendarDays size={17} /><span>{meeting.title}</span><small>{meeting.time}</small></button>)}
                  </div>
                )}
                {!Array.isArray(searchResults) && searchResults.people.length > 0 && (
                  <div className="search-group"><span className="search-group-title">Контакты</span>
                    {searchResults.people.map((person) => <button key={person.chatId ?? person.name} onClick={() => startCall(`Звонок: ${person.name}`)}><Avatar person={person} size="small" /><span>{person.name}</span><Video size={16} /></button>)}
                  </div>
                )}
                {remoteSearch.users.length > 0 && (
                  <div className="search-group"><span className="search-group-title">Люди в Телемосте</span>
                    {remoteSearch.users
                      .filter((hit) => !(!Array.isArray(searchResults) && searchResults.people.some((person) => (hit.user.chat_id && person.chatId === hit.user.chat_id) || person.name === hit.user.display_name)))
                      .slice(0, 6)
                      .map((hit, index) => {
                        const person = personFromUser(hit.user, index);
                        return (
                          <button key={hit.user.id} onClick={() => hit.user.chat_id ? openChatForPerson(person) : startCall(`Звонок: ${person.name}`)}>
                            <Avatar person={person} size="small" />
                            <span><HighlightedText text={person.name} fragments={hit.highlights?.find((highlight) => highlight.field === 'display_name')?.fragments} /></span>
                            {hit.user.chat_id ? <MessageCircle size={16} /> : <Video size={16} />}
                          </button>
                        );
                      })}
                  </div>
                )}
                {remoteSearch.messages.length > 0 && (
                  <div className="search-group"><span className="search-group-title">Сообщения</span>
                    {remoteSearch.messages.slice(0, 6).map((hit) => {
                      const chatName = conversations.find((conversation) => conversation.id === hit.message.chat?.id)?.person.name ?? 'Чат Телемоста';
                      return (
                        <button key={hit.message.id} className="search-message" onClick={() => openSearchMessage(hit)}>
                          <MessageCircle size={17} />
                          <span className="search-message-copy">
                            <strong><HighlightedText text={hit.message.text ?? 'Вложение'} fragments={hit.highlights?.find((highlight) => highlight.field === 'text')?.fragments} /></strong>
                            <small>{hit.message.author.display_name ?? 'Участник'} · {chatName}</small>
                          </span>
                          <ChevronRight size={16} />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="topbar-actions">
            <button className={`integration-status integration-${integrationStatus}`} onClick={() => setModal('integration')}><span />{integrationStatus === 'connected' ? 'Телемост подключён' : integrationStatus === 'loading' ? 'Проверка подключения' : integrationStatus === 'error' ? 'Ошибка подключения' : 'Демо-режим'}</button>
            {isDesktopApp && <button className="web-mode-button" onClick={() => setAppMode('web')} title="Открыть официальный веб-Телемост целиком"><Globe size={16} /><span>Веб-Телемост</span></button>}
            <button className="icon-button theme-toggle" aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}</button>
            <button className="icon-button help-top" aria-label="Помощь" onClick={() => setModal('help')}><CircleHelp size={20} /></button>
            <div className="notifications-wrap">
              <button className={`icon-button ${notificationsOpen ? 'selected' : ''}`} aria-label="Уведомления" onClick={() => setNotificationsOpen(!notificationsOpen)}>
                <Bell size={20} />{(notificationLog.length > 0 || integrationStatus !== 'connected') && <span className="notification-dot" />}
              </button>
              {notificationsOpen && (
                <div className="notifications-panel">
                  <div className="popover-title"><strong>Уведомления</strong><button onClick={() => { setNotificationLog([]); setNotificationsOpen(false); }}>{notificationLog.length > 0 ? 'Очистить' : 'Прочитать все'}</button></div>
                  {notificationLog.length > 0 ? (
                    notificationLog.map((item) => (
                      <div className="notification-item" key={item.id}><span className="notification-icon yellow"><MessageCircle size={18} /></span><div><strong>{item.title}</strong><p>{item.body}</p><small>{item.time}</small></div></div>
                    ))
                  ) : integrationStatus === 'connected' ? (
                    <div className="notification-empty"><Bell size={22} /><span>Новых уведомлений нет</span></div>
                  ) : (
                    <>
                      <div className="notification-item"><span className="notification-icon yellow"><CalendarDays size={18} /></span><div><strong>Скоро начнётся встреча</strong><p>Синхронизация команды · в 12:30</p><small>2 минуты назад</small></div></div>
                      <div className="notification-item"><span className="notification-icon green"><UserPlus size={18} /></span><div><strong>Новое приглашение</strong><p>Мария пригласила вас на обзор исследования</p><small>1 час назад</small></div></div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        <div className={`page-content ${view === 'chats' ? 'chat-page-content' : ''}`}>
          {view !== 'chats' && <div className="page-heading">
            <div>
              {view === 'home' && <span className="date-eyebrow">{todayFormatted}</span>}
              <h1>{pageTitles[view].title}</h1>
              <p>{pageTitles[view].subtitle}</p>
            </div>
            {view !== 'contacts' && (
              <button className="secondary-button heading-action" onClick={() => openNewMeeting('later')}><CalendarPlus size={18} />Запланировать</button>
            )}
          </div>}

          {view === 'home' && (
            <div className="home-layout">
              <div className="home-primary">
                {isLiveHome ? (
                  nextUserMeeting ? (
                    <section className="next-meeting-card">
                      <div className="next-meeting-top"><span className="live-label"><span />Ближайшая встреча</span><span className="starts-in">{nextUserMeeting.date === todayValue ? `сегодня в ${nextUserMeeting.time}` : nextUserMeeting.date}</span></div>
                      <h2>{nextUserMeeting.title}</h2>
                      <div className="next-meeting-meta"><Clock size={17} /><span>{nextUserMeeting.time}–{formatEndTime(nextUserMeeting.time, nextUserMeeting.duration)}</span><span className="meta-divider" /><CalendarDays size={17} /><span>{nextUserMeeting.id.startsWith('ics-') ? 'Яндекс Календарь' : 'Запланировано в приложении'}</span></div>
                      <div className="next-meeting-bottom">
                        <div className="meeting-attendees">
                          <div className="avatar-stack">{activeContacts.slice(0, 4).map((person) => <Avatar key={person.name} person={person} size="small" />)}</div>
                          {nextUserMeeting.joinUrl && <button className="copy-link" onClick={() => copyMeetingLink(nextUserMeeting.joinUrl)} aria-label="Скопировать ссылку на встречу"><Link size={16} /><span>Скопировать ссылку</span></button>}
                        </div>
                        <button className="primary-button join-button" onClick={() => openScheduledMeeting(nextUserMeeting.joinUrl, nextUserMeeting.title)}>Подключиться<ArrowUpRight size={19} /></button>
                      </div>
                      <div className="meeting-decoration"><Video size={62} strokeWidth={1.2} /></div>
                    </section>
                  ) : (
                    <section className="next-meeting-card">
                      <div className="next-meeting-top"><span className="live-label"><span />Рабочее пространство</span><span className="starts-in">{unreadMessages > 0 ? `${unreadMessages} непрочитанных` : 'Яндекс Телемост'}</span></div>
                      <h2>Начните встречу или подключите календарь</h2>
                      <div className="next-meeting-meta"><Clock size={17} /><span>Мгновенная комната Телемоста</span><span className="meta-divider" /><Users size={17} /><span>{activeContacts.length} коллег в контактах</span></div>
                      <div className="next-meeting-bottom">
                        <div className="meeting-attendees">
                          <div className="avatar-stack">{activeContacts.slice(0, 4).map((person) => <Avatar key={person.name} person={person} size="small" />)}</div>
                          <button className="copy-link" onClick={() => setModal('calendar-sync')}><CalendarDays size={16} /><span>Подключить Яндекс Календарь</span></button>
                        </div>
                        <button className="primary-button join-button" onClick={() => openNewMeeting('now')}>Создать встречу<ArrowUpRight size={19} /></button>
                      </div>
                      <div className="meeting-decoration"><Video size={62} strokeWidth={1.2} /></div>
                    </section>
                  )
                ) : (
                  <section className="next-meeting-card">
                    <div className="next-meeting-top"><span className="live-label"><span />Ближайшая встреча</span><span className="starts-in">через 12 минут</span></div>
                    <h2>Синхронизация команды</h2>
                    <div className="next-meeting-meta"><Clock size={17} /><span>12:30–13:15</span><span className="meta-divider" /><Users size={17} /><span>6 участников</span></div>
                    <div className="next-meeting-bottom">
                      <div className="meeting-attendees">
                        <div className="avatar-stack">{contacts.slice(0, 4).map((person) => <Avatar key={person.name} person={person} size="small" />)}<span className="avatar avatar-small avatar-more">+2</span></div>
                        <button className="copy-link" onClick={() => copyMeetingLink()} aria-label="Скопировать ссылку на встречу"><Link size={16} /><span>Скопировать ссылку</span></button>
                      </div>
                      <button className="primary-button join-button" onClick={() => startCall('Синхронизация команды')}>Подключиться<ArrowUpRight size={19} /></button>
                    </div>
                    <div className="meeting-decoration"><Video size={62} strokeWidth={1.2} /></div>
                  </section>
                )}

                <div className="quick-actions">
                  <button className="quick-card quick-card-yellow" onClick={() => openNewMeeting()}>
                    <span className="quick-icon"><Video size={23} /></span>
                    <span><strong>Начать сейчас</strong><small>Создать мгновенную встречу</small></span>
                    <ChevronRight size={20} />
                  </button>
                  <button className="quick-card" onClick={() => { setJoinCode(''); setModal('join'); }}>
                    <span className="quick-icon"><Link size={22} /></span>
                    <span><strong>Войти по коду</strong><small>Введите код или ссылку</small></span>
                    <ChevronRight size={20} />
                  </button>
                </div>

                <section className="schedule-card">
                  {isLiveHome ? (
                    <>
                      <div className="section-heading"><div><h2>{allUserMeetings.length > 0 ? 'Ваше расписание' : 'Непрочитанные чаты'}</h2><span>{allUserMeetings.length > 0 ? `${allUserMeetings.length} встреч в календаре` : `${unreadMessages} требуют внимания`}</span></div><button onClick={() => navigate(allUserMeetings.length > 0 ? 'calendar' : 'chats')}>{allUserMeetings.length > 0 ? 'Открыть календарь' : 'Все чаты'}<ChevronRight size={16} /></button></div>
                      <div className="meeting-list">
                        {allUserMeetings.length > 0 ? (
                          allUserMeetings.slice(0, 6).map((meeting, idx) => (
                            <div className="meeting-row" key={meeting.id}>
                              <div className="meeting-time"><strong>{meeting.time}</strong><small>{formatEndTime(meeting.time, meeting.duration)}</small></div>
                              <span className={`meeting-color meeting-color-${(idx % 3) + 1}`} />
                              <div className="meeting-info"><strong>{meeting.title}</strong><span>{meeting.date === todayValue ? 'Сегодня' : meeting.date} · {meeting.joinUrl ? 'Ссылка Телемоста готова' : 'Событие календаря'}</span></div>
                              {!meeting.id.startsWith('ics-') && <button className="icon-button" aria-label={`Удалить встречу: ${meeting.title}`} onClick={() => deleteCalendarMeeting(meeting.id)}><Trash2 size={16} /></button>}
                              <button className="row-join" onClick={() => openScheduledMeeting(meeting.joinUrl, meeting.title)}><Video size={17} /><span>Войти</span></button>
                            </div>
                          ))
                        ) : (
                          conversations.filter((item) => item.unread > 0).slice(0, 5).map((item, idx) => (
                            <div className="meeting-row" key={item.id}>
                              <Avatar person={item.person} size="small" />
                              <span className={`meeting-color meeting-color-${(idx % 3) + 1}`} />
                              <div className="meeting-info"><strong>{item.person.name}</strong><span>{item.person.role}</span></div>
                              <button className="row-join" onClick={() => { navigate('chats'); selectConversation(item.id); }}><MessageCircle size={16} /><span>Открыть</span></button>
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="section-heading"><div><h2>Сегодня</h2><span>3 встречи · 2 часа 30 минут</span></div><button onClick={() => navigate('calendar')}>Весь день<ChevronRight size={16} /></button></div>
                      <div className="meeting-list">
                        {initialMeetings.map((meeting) => (
                          <div className={`meeting-row ${meeting.done ? 'meeting-done' : ''}`} key={meeting.id}>
                            <div className="meeting-time"><strong>{meeting.time}</strong><small>{meeting.end}</small></div>
                            <span className={`meeting-color meeting-color-${meeting.id}`} />
                            <div className="meeting-info"><strong>{meeting.title}</strong><span>{meeting.type} · {meeting.people.length + 1} участника</span></div>
                            <div className="avatar-stack meeting-row-avatars">{meeting.people.map((person) => <Avatar key={person.name} person={person} size="small" />)}</div>
                            {meeting.done ? <span className="done-label"><Check size={14} />Завершена</span> : <button className="row-join" onClick={() => startCall(meeting.title)}><Video size={17} /><span>Войти</span></button>}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              </div>

              <aside className="home-rail">
                <section className="mini-calendar-card">
                  <div className="mini-calendar-header"><h2>{monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)}</h2><div><button className="icon-button" aria-label="Предыдущий месяц" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}><ChevronLeft size={17} /></button><button className="icon-button" aria-label="Следующий месяц" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}><ChevronRight size={17} /></button></div></div>
                  <div className="weekday-row">{['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day) => <span key={day}>{day}</span>)}</div>
                  <div className="month-grid">
                    {monthDays.map((day, index) => {
                      if (!day) return <span key={index} />;
                      const selectedDate = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day);
                      const selectedValue = dateValue(selectedDate);
                      const offset = Math.floor((Date.UTC(selectedDate.getFullYear(), selectedDate.getMonth(), day) - Date.UTC(currentMonday.getFullYear(), currentMonday.getMonth(), currentMonday.getDate())) / 604800000);
                      const hasEvents = allUserMeetings.some((meeting) => meeting.date === selectedValue);
                      return <button key={index} className={`${selectedValue === todayValue ? 'today' : ''} ${hasEvents ? 'has-events' : ''}`} onClick={() => {
                        setWeekOffset(offset);
                        navigate('calendar');
                      }}>{day}</button>;
                    })}
                  </div>
                  <button className="calendar-link" onClick={() => navigate('calendar')}>Открыть календарь<ArrowUpRight size={16} /></button>
                </section>

                <section className="online-card">
                  <div className="section-heading"><div><h2>{integrationStatus === 'connected' ? 'Коллеги' : 'На связи'}</h2><span>{integrationStatus === 'connected' ? `${activeContacts.length} контактов` : '5 человек'}</span></div><button className="icon-button" aria-label="Все контакты" onClick={() => navigate('contacts')}><ArrowUpRight size={18} /></button></div>
                  <div className="online-list">
                    {(integrationStatus === 'connected' ? activeContacts.slice(0, 5) : contacts.filter((person) => person.status === 'online').slice(0, 4)).map((person) => (
                      <div className="online-person" key={person.chatId ?? person.name}>
                        <Avatar person={person} showStatus />
                        <div><strong>{person.name}</strong><span>{person.role}</span></div>
                        <button className="icon-button" aria-label={`Написать: ${person.name}`} onClick={() => openChatForPerson(person)}><MessageCircle size={16} /></button>
                        <button className="icon-button" aria-label={`Позвонить: ${person.name}`} onClick={() => startCall(`Звонок: ${person.name}`)}><Video size={17} /></button>
                      </div>
                    ))}
                  </div>
                  <button className="all-contacts-button" onClick={() => navigate('contacts')}>Все контакты<ChevronRight size={16} /></button>
                </section>
              </aside>
            </div>
          )}

          {view === 'chats' && (
            <section className={`messenger ${mobileConversationOpen ? 'mobile-conversation-open' : ''}`}>
              <aside className="conversation-sidebar">
                <div className="conversation-sidebar-header"><div><h1>Сообщения</h1><span>{integrationStatus === 'connected' ? `Яндекс Телемост · ${conversations.length}` : 'Демо-переписка'}</span></div><div className="conversation-sidebar-actions">{integrationStatus === 'connected' && <button className="icon-button" aria-label="Обновить чаты" onClick={() => void connectTelemost()} disabled={chatsLoading}><RefreshCw size={17} /></button>}<button className="icon-button" aria-label="Создать чат" onClick={startNewChat} disabled={integrationStatus === 'connected'} title={integrationStatus === 'connected' ? 'Создание чатов недоступно в публичном API' : undefined}><Plus size={19} /></button></div></div>
                <div className="conversation-search"><Search size={17} /><input value={chatQuery} onChange={(event) => setChatQuery(event.target.value)} placeholder="Поиск по чатам" aria-label="Поиск по чатам" />{chatQuery && <button aria-label="Очистить поиск по чатам" onClick={() => setChatQuery('')}><X size={15} /></button>}</div>
                <div className="conversation-filters">
                  <button className={chatFilter === 'all' ? 'active' : ''} onClick={() => setChatFilter('all')}>Все</button>
                  <button className={chatFilter === 'unread' ? 'active' : ''} onClick={() => setChatFilter('unread')}>Непрочитанные<span>{unreadMessages}</span></button>
                  {integrationStatus === 'connected' && (
                    <>
                      <button className={chatFilter === 'private' ? 'active' : ''} onClick={() => setChatFilter('private')}>Личные</button>
                      <button className={chatFilter === 'group' ? 'active' : ''} onClick={() => setChatFilter('group')}>Группы</button>
                    </>
                  )}
                </div>
                <div className="conversation-list">
                  {visibleConversations.map((conversation) => {
                    const lastMessage = conversation.messages.at(-1);
                    const pinned = pinnedChats.includes(conversation.id);
                    const preview = lastMessage
                      ? `${lastMessage.from === 'me' ? 'Вы: ' : ''}${lastMessage.text || (lastMessage.attachments?.length ? `Файл: ${lastMessage.attachments[0].name}` : lastMessage.meetingUrl ? 'Встреча в Телемосте' : '')}`
                      : 'Начните переписку';
                    return (
                      <div
                        className={`conversation-item ${activeConversation.id === conversation.id ? 'active' : ''} ${conversation.unread ? 'unread' : ''} ${pinned ? 'is-pinned' : ''}`}
                        key={conversation.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => selectConversation(conversation.id)}
                        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectConversation(conversation.id); } }}
                      >
                        <Avatar person={conversation.person} showStatus={conversation.id !== 'product-team'} />
                        <span className="conversation-copy">
                          <span className="conversation-title"><strong>{conversation.person.name}</strong><small>{lastMessage?.time ?? ''}</small></span>
                          <span className="conversation-preview">{preview}</span>
                        </span>
                        <button
                          className={`conversation-pin ${pinned ? 'pinned' : ''}`}
                          aria-label={`${pinned ? 'Открепить чат' : 'Закрепить чат'}: ${conversation.person.name}`}
                          onClick={(event) => { event.stopPropagation(); togglePin(conversation.id, conversation.person.name); }}
                        ><Pin size={14} /></button>
                        {conversation.unread > 0 && <span className="conversation-badge">{conversation.unread}</span>}
                      </div>
                    );
                  })}
                  {visibleConversations.length === 0 && <div className="conversation-list-empty"><MessageCircle size={28} /><strong>Диалоги не найдены</strong><span>Попробуйте изменить запрос или фильтр</span><button onClick={() => { setChatQuery(''); setChatFilter('all'); }}>Сбросить фильтры</button></div>}
                </div>
              </aside>

              {activeConversation ? <article className="conversation-view">
                <header className="conversation-header">
                  <button className="mobile-chat-back icon-button" aria-label="Назад к чатам" onClick={() => setMobileConversationOpen(false)}><ArrowLeft size={20} /></button>
                  <Avatar person={activeConversation.person} showStatus={integrationStatus !== 'connected' && activeConversation.id !== 'product-team'} />
                  <div className="conversation-person"><h2>{activeConversation.person.name}</h2><p>{integrationStatus === 'connected' || activeConversation.id === 'product-team' ? activeConversation.person.role : activeConversation.person.status === 'online' ? 'В сети' : activeConversation.person.status === 'busy' ? 'Не беспокоить' : 'Не в сети'}</p></div>
                  <div className="conversation-actions">{integrationStatus === 'connected' && activeConversation.chatType && activeConversation.chatType !== 'private' && <button className="icon-button" aria-label="Участники чата" onClick={() => void openMembers(activeConversation)}><Users size={18} /></button>}<button className="chat-call-button" onClick={() => startCall(`Звонок: ${activeConversation.person.name}`)}><Video size={18} /><span>Видеозвонок</span></button><button className="icon-button" aria-label="Информация о чате" onClick={() => setToast(activeConversation.id === 'product-team' ? 'В группе 6 участников' : activeConversation.person.role)}><MoreHorizontal size={19} /></button></div>
                </header>
                <div className="conversation-messages" ref={messageListRef}>
                  <div className="message-date"><span>Сегодня</span></div>
                  {activeConversation.messages.length === 0 && <div className="new-conversation-empty"><Avatar person={activeConversation.person} size="large" /><h3>Начните переписку</h3><p>Отправьте первое сообщение — {activeConversation.person.name} увидит его в этом чате</p></div>}
                  {activeConversation.messages.map((item) => (
                    <div className={`direct-message ${item.from === 'me' ? 'from-me' : 'from-them'}`} key={item.id}>
                      <div className="message-bubble">
                        {item.sender && <strong>{item.sender}</strong>}
                        {item.replyTo && <div className="message-reply-quote"><strong>{item.replyTo.sender}</strong><span>{item.replyTo.text}</span></div>}
                        {item.text && <p>{item.text}</p>}
                        {item.attachments?.map((file, fileIndex) => (
                          <span className="attachment-chip" key={`${file.name}-${fileIndex}`}><FileText size={16} /><span><strong>{file.name}</strong>{file.size ? <small>{formatBytes(file.size)}</small> : null}</span></span>
                        ))}
                        {item.meetingUrl && <button className="meeting-join-chip" onClick={() => openScheduledMeeting(item.meetingUrl, 'Встреча в Телемосте')}><Video size={16} /><span>Встреча в Телемосте · Подключиться</span><ArrowUpRight size={14} /></button>}
                        <span className="message-meta">{item.time}{item.threadId && <button className="thread-link" onClick={() => void openThread(item, activeConversation.id)}><MessagesSquare size={12} />Тред</button>}{item.from === 'me' && <CheckCheck size={13} />}</span>
                      </div>
                      {integrationStatus !== 'connected' && <div className="message-actions">
                        <button aria-label={`Ответить на сообщение: ${item.text}`} onClick={() => startReply(item)}><CornerUpLeft size={15} /></button>
                        <button aria-label={`Удалить сообщение: ${item.text}`} onClick={() => deleteMessage(item.id)}><Trash2 size={15} /></button>
                      </div>}
                    </div>
                  ))}
                </div>
                {integrationStatus === 'connected' ? <div className="read-only-note"><Lock size={16} /><span>Публичный API позволяет только читать сообщения.</span><a href="https://telemost.yandex.ru/" target="_blank" rel="noreferrer">Написать в браузере<ArrowUpRight size={15} /></a></div> : <form className="message-composer" onSubmit={sendChatMessage}>
                  {replyingTo && <div className="reply-composer-preview"><CornerUpLeft size={17} /><span><strong>Ответ: {replyingTo.from === 'me' ? 'Вы' : replyingTo.sender ?? activeConversation.person.name}</strong><small>{replyingTo.text}</small></span><button type="button" aria-label="Отменить ответ" onClick={() => setReplyingTo(null)}><X size={17} /></button></div>}
                  <div className="composer-controls">
                    <button type="button" className="attachment-button" aria-label="Прикрепить файл к сообщению" onClick={() => setToast('Выберите файл для отправки')}><Paperclip size={20} /></button>
                    <input ref={composerRef} value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} placeholder="Написать сообщение..." aria-label="Сообщение в чат" />
                    <button className="message-send" aria-label="Отправить сообщение в чат" disabled={!messageDraft.trim()}><Send size={18} /></button>
                  </div>
                </form>}
              </article> : <div className="conversation-empty"><MessageCircle size={35} /><h2>{chatsLoading ? 'Загружаем ваши чаты' : 'В Телемосте пока нет чатов'}</h2><p>{chatsLoading ? 'Получаем переписку через защищённое подключение' : 'Начните переписку в официальном приложении Телемоста'}</p></div>}
            </section>
          )}

          {view === 'calendar' && (
            <section className="calendar-page-card">
              <div className="calendar-toolbar">
                <div className="calendar-nav"><button className="secondary-button" onClick={() => setWeekOffset(0)}>Сегодня</button><button className="icon-button" aria-label="Предыдущая неделя" onClick={() => setWeekOffset(weekOffset - 1)}><ChevronLeft size={19} /></button><button className="icon-button" aria-label="Следующая неделя" onClick={() => setWeekOffset(weekOffset + 1)}><ChevronRight size={19} /></button><strong>{weekRange}</strong></div>
                <div className="calendar-actions">
                  <button className="secondary-button" onClick={() => setModal('calendar-sync')}><RefreshCw size={16} />{calendarIcsUrl ? 'Яндекс Календарь подключён' : 'Яндекс Календарь'}</button>
                  <button className="icon-button" aria-label="Настройки календаря" onClick={() => setModal('settings')}><SlidersHorizontal size={18} /></button>
                </div>
              </div>
              <div className="calendar-source-note"><CalendarDays size={15} />{calendarIcsUrl ? `Синхронизировано с Яндекс Календарём (${syncedCalendarMeetings.length} встреч) и локальным расписанием.` : integrationStatus === 'connected' ? 'Ваши запланированные встречи с реальными ссылками Телемоста. Расписание хранится на этом компьютере.' : 'Демо-расписание. Запланированные здесь встречи сохраняются на этом компьютере.'}</div>
              <div className="week-calendar-scroll">
                <div className="week-calendar">
                  <div className="week-header time-header"><span>GMT+3</span></div>
                  {weekDates.map((date) => {
                    const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' }).format(date).replace('.', '');
                    return <div className={`week-header ${dateValue(date) === todayValue ? 'current-day' : ''}`} key={date.toISOString()}><span>{weekday}</span><strong>{date.getDate()}</strong></div>;
                  })}
                  <div className="time-axis">{Array.from({ length: 10 }, (_, index) => <span key={index} style={{ height: 72 }}>{String(index + 9).padStart(2, '0')}:00</span>)}</div>
                  {Array.from({ length: 7 }, (_, day) => (
                    <div className={`week-day ${dateValue(weekDates[day]) === todayValue ? 'current-column' : ''}`} key={day}>
                      {Array.from({ length: 10 }, (_, hour) => <div className="week-hour-line" key={hour} />)}
                      {calendarEvents.filter((event) => event.day === day).map((event) => <button key={event.id} className={`calendar-event event-${event.color}`} style={{ top: (event.start - 9) * 72 + 5, height: event.duration * 72 - 9 }} onClick={() => openScheduledMeeting(event.joinUrl, event.title)} title={event.joinUrl ? 'Открыть встречу в браузере' : undefined}><strong>{event.title}</strong><span>{Math.floor(event.start)}:{String(Math.round((event.start % 1) * 60)).padStart(2, '0')}</span></button>)}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {view === 'contacts' && (
            <section className="contacts-page">
              <div className="contacts-toolbar"><div className="contact-search"><Search size={18} /><input value={contactQuery} onChange={(event) => setContactQuery(event.target.value)} placeholder="Найти контакт" aria-label="Найти контакт" /></div><button className="secondary-button" onClick={() => setToast('Ссылка-приглашение скопирована')}><UserPlus size={18} />Пригласить</button></div>
              <div className="contacts-summary"><span>{filteredContacts.length} контактов</span><span><i />{activeContacts.filter((person) => person.status === 'online').length} человек на связи</span></div>
              <div className="contacts-grid">
                {filteredContacts.map((person) => (
                  <article className="contact-card" key={person.chatId ?? person.name}>
                    <div className="contact-card-top"><Avatar person={person} size="large" showStatus /><button className={`icon-button contact-pin ${pinnedChats.includes(person.chatId ?? person.name) ? 'pinned' : ''}`} aria-label={`${pinnedChats.includes(person.chatId ?? person.name) ? 'Открепить контакт' : 'Закрепить контакт'}: ${person.name}`} onClick={() => togglePin(person.chatId ?? person.name, person.name)}><Pin size={17} /></button></div>
                    <h2>{person.name}</h2><p>{person.role}</p>
                    <span className={`contact-status status-text-${person.status}`}>{person.status === 'online' ? 'На связи' : person.status === 'busy' ? 'Не беспокоить' : 'Не в сети'}</span>
                    <div className="contact-actions"><button className="primary-button" onClick={() => startCall(`Звонок: ${person.name}`)}><Video size={17} />Позвонить</button><button className="secondary-button" aria-label={`Написать: ${person.name}`} onClick={() => openChatForPerson(person)}><MessageCircle size={17} /></button></div>
                  </article>
                ))}
              </div>
              {filteredContacts.length === 0 && <div className="empty-state"><Users size={34} /><h2>Контакты не найдены</h2><p>Попробуйте изменить поисковый запрос</p><button className="secondary-button" onClick={() => setContactQuery('')}>Сбросить поиск</button></div>}
            </section>
          )}
        </div>
      </main>

      {modal && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null); }}>
          <section className={`modal ${modal === 'settings' ? 'settings-modal' : ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <button className="modal-close icon-button" aria-label="Закрыть" onClick={() => setModal(null)}><X size={21} /></button>
            {modal === 'new' && (
              <>
                <span className="modal-icon"><Video size={24} /></span><h2 id="modal-title">Новая встреча</h2><p className="modal-subtitle">Общайтесь с командой без лишних сложностей</p>
                <div className="segmented-control"><button className={meetingMode === 'now' ? 'active' : ''} onClick={() => { setMeetingMode('now'); setMeetingName('Встреча Анны'); }}><Video size={17} />Начать сейчас</button><button className={meetingMode === 'later' ? 'active' : ''} onClick={() => { setMeetingMode('later'); setMeetingName(''); }}><CalendarDays size={17} />Запланировать</button></div>
                <form onSubmit={meetingMode === 'now' ? (event) => { event.preventDefault(); startCall(meetingName); } : scheduleMeeting}>
                  <label className="field-label">Название встречи<input className="text-input" value={meetingName} onChange={(event) => setMeetingName(event.target.value)} placeholder="Например, обсуждение проекта" required autoFocus /></label>
                  {integrationStatus === 'connected' && (
                    <div className="meeting-options">
                      <label className="field-label">Зал ожидания<select className="text-input" value={waitingRoomLevel} onChange={(event) => setWaitingRoomLevel(event.target.value as 'PUBLIC' | 'ORGANIZATION' | 'ADMINS')}><option value="PUBLIC">Без зала ожидания</option><option value="ORGANIZATION">Для внешних участников</option><option value="ADMINS">Для всех, кроме организаторов</option></select></label>
                      <div className="meeting-option-toggles">
                        <label className="checkbox-row"><input type="checkbox" checked={autoRecording} onChange={(event) => setAutoRecording(event.target.checked)} /><span><strong>Запись в облако</strong><small>Автоматически, если позволяет тариф организации</small></span></label>
                        <label className="checkbox-row"><input type="checkbox" checked={autoSummary} onChange={(event) => setAutoSummary(event.target.checked)} /><span><strong>Конспект встречи</strong><small>Автоматическое резюме после звонка</small></span></label>
                      </div>
                      <label className="field-label">Соорганизаторы<input className="text-input" value={cohostEmails} onChange={(event) => setCohostEmails(event.target.value)} placeholder="Email через запятую, до 30 человек" /></label>
                    </div>
                  )}
                  {meetingMode === 'now' ? (
                    <><div className="device-check"><span><Camera size={19} />Камера и микрофон</span><span className="device-ready"><CheckCircle2 size={16} />Готовы к встрече</span></div><div className="device-toggles"><button type="button" className={cameraEnabled ? 'device-toggle active' : 'device-toggle'} onClick={() => setCameraEnabled(!cameraEnabled)}>{cameraEnabled ? <Video size={18} /> : <VideoOff size={18} />}Камера</button><button type="button" className={micEnabled ? 'device-toggle active' : 'device-toggle'} onClick={() => setMicEnabled(!micEnabled)}>{micEnabled ? <Mic size={18} /> : <MicOff size={18} />}Микрофон</button></div></>
                  ) : (
                    <><div className="form-row"><label className="field-label">Дата<input className="text-input" type="date" value={scheduleDate} onChange={(event) => setScheduleDate(event.target.value)} required /></label><label className="field-label">Время<input className="text-input" type="time" min="09:00" max="17:59" value={scheduleTime} onChange={(event) => setScheduleTime(event.target.value)} required /></label></div><label className="field-label">Продолжительность<select className="text-input" value={scheduleDuration} onChange={(event) => setScheduleDuration(Number(event.target.value))}><option value={45}>45 минут</option><option value={30}>30 минут</option><option value={60}>1 час</option><option value={90}>1 час 30 минут</option></select></label><label className="field-label">Участники<div className="invite-input"><UserPlus size={18} /><input placeholder="Имя или электронная почта" /></div></label></>
                  )}
                  <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal(null)}>Отмена</button><button className="primary-button" type="submit" disabled={meetingLoading}>{meetingMode === 'now' ? <Video size={18} /> : <CalendarPlus size={18} />}{meetingLoading ? 'Создаём в Телемосте…' : meetingMode === 'now' ? 'Начать встречу' : 'Запланировать'}</button></div>
                </form>
              </>
            )}
            {modal === 'join' && (
              <form onSubmit={joinMeeting}>
                <span className="modal-icon"><Link size={24} /></span><h2 id="modal-title">Войти по коду</h2><p className="modal-subtitle">Вставьте ссылку или код из приглашения</p>
                <label className="field-label">Ссылка или код встречи<div className="code-input"><Link size={19} /><input value={joinCode} onChange={(event) => setJoinCode(event.target.value)} placeholder="telemost.ru/j/..." autoFocus required minLength={4} /></div></label>
                <div className="privacy-note"><ShieldCheck size={19} /><span>Подключение защищено. Организатор увидит ваше имя перед входом.</span></div>
                <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal(null)}>Отмена</button><button className="primary-button" type="submit" disabled={joinCode.trim().length < 4}>Подключиться<ArrowUpRight size={18} /></button></div>
              </form>
            )}
            {modal === 'new-chat' && (
              <>
                <span className="modal-icon"><MessageCircle size={24} /></span>
                <h2 id="modal-title">Новый чат</h2>
                <p className="modal-subtitle">Обсуждайте рабочие задачи лично или в группе</p>
                <div className="segmented-control">
                  <button className={newChatMode === 'direct' ? 'active' : ''} onClick={() => setNewChatMode('direct')}><MessageCircle size={17} />Личный чат</button>
                  <button className={newChatMode === 'group' ? 'active' : ''} onClick={() => setNewChatMode('group')}><Users size={17} />Группа</button>
                </div>
                <form onSubmit={createGroupChat}>
                  {newChatMode === 'group' && <label className="field-label">Название группы<input className="text-input" value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="Например, команда проекта" required autoFocus /></label>}
                  <label className="field-label">Участники<div className="contact-search"><Search size={18} /><input value={newChatQuery} onChange={(event) => setNewChatQuery(event.target.value)} placeholder="Имя или должность" aria-label="Поиск контакта для чата" autoFocus={newChatMode === 'direct'} /></div></label>
                  <div className="new-chat-contacts">
                    {newChatContacts.map((person) => newChatMode === 'direct' ? (
                      <button type="button" className="new-chat-contact" key={person.name} onClick={() => openChatForPerson(person)}><Avatar person={person} showStatus /><span><strong>{person.name}</strong><small>{person.role}</small></span><ChevronRight size={18} /></button>
                    ) : (
                      <label className="new-chat-contact" key={person.name}><input type="checkbox" checked={selectedParticipants.includes(person.name)} onChange={() => setSelectedParticipants((names) => names.includes(person.name) ? names.filter((name) => name !== person.name) : [...names, person.name])} /><Avatar person={person} /><span><strong>{person.name}</strong><small>{person.role}</small></span></label>
                    ))}
                    {newChatContacts.length === 0 && <div className="new-chat-empty">Контакты не найдены</div>}
                  </div>
                  {newChatMode === 'group' && <div className="modal-actions"><span className="participant-count">Выбрано: {selectedParticipants.length}</span><button className="primary-button" type="submit" disabled={!groupName.trim() || selectedParticipants.length < 2}>Создать группу<Users size={18} /></button></div>}
                </form>
              </>
            )}
            {modal === 'integration' && (
              <>
                <span className="modal-icon"><ShieldCheck size={24} /></span>
                <h2 id="modal-title">Подключение к Телемосту</h2>
                <div className="hybrid-web-banner">
                  <div>
                    <strong>Быстрый вход без Client ID и Secret</strong>
                    <span>Открывает чаты и видеозвонки внутри окна приложения с обычным входом в Яндекс ID / SSO.</span>
                  </div>
                  <button type="button" className="secondary-button" onClick={() => openEmbeddedTelemost('https://telemost.yandex.ru/')}>Открыть веб-режим в окне<ArrowUpRight size={16} /></button>
                </div>
                {integrationStatus === 'connected' ? (
                  <><div className="connected-account"><CheckCircle2 size={24} /><div><strong>{telemostUser?.display_name ?? 'Пользователь Яндекс ID'}</strong><span>Аккаунт подключён. Чаты и встречи загружаются из Телемоста.</span></div></div><div className="scope-list"><span>Выданные разрешения</span><code>telemost-api:conferences.create</code><code>telemost-api:chats.read</code></div><div className="privacy-note"><Lock size={19} /><span>Токены хранятся только на локальном сервере. Срок доступа продлевается автоматически, браузер токены не получает.</span></div><div className="modal-actions">{oauthConfigured && <button className="secondary-button" onClick={() => void signOut()}>Выйти</button>}<button className="secondary-button" onClick={() => void connectTelemost()} disabled={chatsLoading}><RefreshCw size={17} />Обновить данные</button><button className="primary-button" onClick={() => setModal(null)}>Готово</button></div></>
                ) : oauthConfigured && !oauthEditing ? (
                  <><p className="modal-subtitle">{oauthWaiting ? 'Вход открыт в браузере. После авторизации приложение подключится автоматически.' : 'Откроется официальная страница Яндекса. Введите там логин и пароль — после разрешения доступа вы автоматически вернётесь в приложение.'}</p><div className="scope-list"><span>Запрашиваемые разрешения</span><code>telemost-api:conferences.create</code><code>telemost-api:chats.read</code></div><div className="privacy-note"><ShieldCheck size={19} /><span>Приложение не получает ваш пароль. Оно получает доступ только к чтению чатов и созданию встреч.</span></div><div className="modal-actions"><button className="secondary-button" onClick={() => setOauthEditing(true)}>Изменить ключи</button><button className="secondary-button" onClick={() => { setOauthWaiting(false); setModal(null); }}>Позже</button><button className="primary-button" onClick={startTelemostSignIn} disabled={oauthWaiting}>{oauthWaiting ? 'Ожидаем вход…' : 'Войти через Яндекс ID'}<ArrowUpRight size={18} /></button></div></>
                ) : (
                  <form className="oauth-setup-form" onSubmit={saveOAuthSettings}><p className="modal-subtitle">Один раз подключите Яндекс ID — дальше вход будет проходить через логин и пароль на официальной странице.</p><ol className="integration-steps"><li><span>1</span><div><strong>Создайте приложение для авторизации</strong><p>В <a href="https://oauth.yandex.ru/client/new/id/" target="_blank" rel="noreferrer">Яндекс OAuth</a> выберите тип «Для авторизации пользователей», платформу «Веб-сервисы» и укажите Callback URI:</p><code>http://127.0.0.1:5173/api/yandex/callback</code></div></li><li><span>2</span><div><strong>Выдайте два разрешения</strong><p><code>telemost-api:conferences.create</code><br /><code>telemost-api:chats.read</code></p></div></li></ol><div className="oauth-fields"><label className="field-label">Client ID<input className="text-input" value={oauthClientId} onChange={(event) => setOauthClientId(event.target.value)} autoComplete="off" required /></label><label className="field-label">Client Secret<input className="text-input" type="password" value={oauthClientSecret} onChange={(event) => setOauthClientSecret(event.target.value)} autoComplete="new-password" required /></label></div><div className="privacy-note"><Lock size={19} /><span>Ключи сохранятся только на этом компьютере. Логин и пароль вы введёте на следующем шаге на сайте Яндекса, а не в приложении.</span></div>{integrationStatus === 'error' && <div className="integration-error">Не удалось подключиться. Проверьте настройки приложения, затем повторите попытку.</div>}<div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setOauthWaiting(false); oauthConfigured ? setOauthEditing(false) : setModal(null); }}>Позже</button><button className="primary-button" type="submit" disabled={oauthSaving || oauthWaiting || !oauthClientId.trim() || !oauthClientSecret.trim()}>{oauthSaving ? 'Сохраняем…' : oauthWaiting ? 'Ожидаем вход…' : 'Сохранить и войти'}<ArrowUpRight size={18} /></button></div></form>
                )}
              </>
            )}
            {modal === 'calendar-sync' && (
              <form onSubmit={handleSyncYandexCalendar}>
                <span className="modal-icon"><CalendarDays size={24} /></span>
                <h2 id="modal-title">Синхронизация с Яндекс Календарём</h2>
                <p className="modal-subtitle">Подключите экспорт расписания (.ics), чтобы видеть рабочие встречи и ссылки Телемоста в сетке недели</p>
                <ol className="integration-steps">
                  <li><span>1</span><div><strong>Откройте настройки календаря</strong><p>В <a href="https://calendar.yandex.ru/" target="_blank" rel="noreferrer">Яндекс Календаре</a> нажмите на шестерёнку рядом с нужным календарём → вкладка «Экспорт».</p></div></li>
                  <li><span>2</span><div><strong>Скопируйте секретный адрес iCal (.ics)</strong><p>Ссылки на встречи <code>telemost.yandex.ru/j/...</code> внутри описания событий распознаются автоматически.</p></div></li>
                </ol>
                <label className="field-label">Секретная ссылка iCal (.ics)<input className="text-input" value={calendarIcsUrl} onChange={(event) => setCalendarIcsUrl(event.target.value)} placeholder="https://calendar.yandex.ru/export/ics.xml?private_token=..." /></label>
                {calendarLastSyncedAt && <div className="privacy-note"><CheckCircle2 size={18} /><span>Синхронизировано встреч: {syncedCalendarMeetings.length}</span></div>}
                <div className="modal-actions">
                  <button type="button" className="secondary-button" onClick={() => setModal(null)}>Отмена</button>
                  <button className="primary-button" type="submit" disabled={calendarSyncing}><RefreshCw size={17} />{calendarSyncing ? 'Синхронизируем…' : 'Синхронизировать'}</button>
                </div>
              </form>
            )}
            {modal === 'meeting-ready' && (
              isDesktopApp ? (
                <><span className="modal-icon"><Video size={24} /></span><h2 id="modal-title">Встреча создана</h2><p className="modal-subtitle">{createdMeetingTitle}</p><div className="created-meeting-link"><Link size={18} /><span>{meetingUrl}</span></div><p className="meeting-ready-note">Встреча откроется прямо здесь, в окне приложения — с камерой, микрофоном и демонстрацией экрана. Поделитесь ссылкой с участниками.</p><div className="modal-actions"><button className="secondary-button" onClick={() => copyMeetingLink(meetingUrl)}><Copy size={17} />Скопировать</button><button className="secondary-button" onClick={() => openInBrowser(meetingUrl)}><Globe size={17} />В браузере</button><button className="primary-button" onClick={() => joinInApp(meetingUrl, createdMeetingTitle)}>Подключиться в приложении<Video size={18} /></button></div></>
              ) : (
                <><span className="modal-icon"><Video size={24} /></span><h2 id="modal-title">Встреча создана</h2><p className="modal-subtitle">{createdMeetingTitle}</p><div className="created-meeting-link"><Link size={18} /><span>{meetingUrl}</span></div><p className="meeting-ready-note">Встреча откроется в официальном веб-клиенте Телемоста. Поделитесь ссылкой с участниками.</p><div className="modal-actions"><button className="secondary-button" onClick={() => copyMeetingLink(meetingUrl)}><Copy size={17} />Скопировать</button><a className="primary-button" href={meetingUrl} target="_blank" rel="noreferrer">Открыть встречу<ArrowUpRight size={18} /></a></div></>
              )
            )}
            {modal === 'settings' && (
              <><span className="modal-icon"><Settings size={24} /></span><h2 id="modal-title">Настройки</h2><p className="modal-subtitle">Настройте Телемост под себя</p><div className="settings-list"><div><span><strong>Тёмная тема</strong><small>Тёмное оформление приложения</small></span><button className={`switch ${theme === 'dark' ? 'on' : ''}`} role="switch" aria-checked={theme === 'dark'} aria-label="Тёмная тема" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><span /></button></div><div><span><strong>Камера при входе</strong><small>Включать видео в новых встречах</small></span><button className={`switch ${cameraEnabled ? 'on' : ''}`} role="switch" aria-checked={cameraEnabled} onClick={() => setCameraEnabled(!cameraEnabled)}><span /></button></div><div><span><strong>Микрофон при входе</strong><small>Включать звук в новых встречах</small></span><button className={`switch ${micEnabled ? 'on' : ''}`} role="switch" aria-checked={micEnabled} onClick={() => setMicEnabled(!micEnabled)}><span /></button></div><div><span><strong>Уведомления о встречах</strong><small>Напоминать за 10 минут до начала</small></span><button className={`switch ${notificationsEnabled ? 'on' : ''}`} role="switch" aria-checked={notificationsEnabled} aria-label="Уведомления о встречах" onClick={() => setNotificationsEnabled(!notificationsEnabled)}><span /></button></div><div><span><strong>Уведомления о сообщениях</strong><small>Системные уведомления Linux о новых сообщениях</small></span><button className={`switch ${messageNotificationsEnabled ? 'on' : ''}`} role="switch" aria-checked={messageNotificationsEnabled} aria-label="Уведомления о сообщениях" onClick={() => setMessageNotificationsEnabled(!messageNotificationsEnabled)}><span /></button></div><div><span><strong>Фоновое обновление чатов</strong><small>Проверять новые сообщения каждые 30 секунд</small></span><button className={`switch ${autoRefreshEnabled ? 'on' : ''}`} role="switch" aria-checked={autoRefreshEnabled} aria-label="Фоновое обновление чатов" onClick={() => setAutoRefreshEnabled(!autoRefreshEnabled)}><span /></button></div></div><div className="modal-actions"><button className="primary-button" onClick={() => { setModal(null); setToast('Настройки сохранены'); }}>Готово</button></div></>
            )}
            {modal === 'members' && (
              <>
                <span className="modal-icon"><Users size={24} /></span>
                <h2 id="modal-title">Участники чата</h2>
                <p className="modal-subtitle">{membersChatName}{chatMembers.length > 0 ? ` · ${chatMembers.length}` : ''}</p>
                {membersLoading ? (
                  <div className="members-loading"><RefreshCw size={18} className="spin-icon" />Загружаем участников…</div>
                ) : (
                  <div className="members-list">
                    {chatMembers.map((member, index) => {
                      const person = personFromUser(member.user, index);
                      return (
                        <div className="member-row" key={member.user.id}>
                          <Avatar person={person} />
                          <span className="member-copy"><strong>{person.name}{member.user.is_bot ? <em className="bot-badge">бот</em> : null}</strong><small>{member.user.login ?? (member.user.id === telemostUser?.id ? 'Это вы' : 'Яндекс Телемост')}</small></span>
                          <span className={`member-role role-${member.role}`}>{member.role === 'admin' ? 'Администратор' : member.role === 'subscriber' ? 'Подписчик' : 'Участник'}</span>
                          {member.user.chat_id && member.user.id !== telemostUser?.id && <button className="icon-button" aria-label={`Написать: ${person.name}`} onClick={() => openChatForPerson(person)}><MessageCircle size={17} /></button>}
                        </div>
                      );
                    })}
                    {chatMembers.length === 0 && <div className="members-loading">Список участников пуст</div>}
                  </div>
                )}
                <div className="modal-actions"><button className="primary-button" onClick={() => setModal(null)}>Готово</button></div>
              </>
            )}
            {modal === 'thread' && (
              <>
                <span className="modal-icon"><MessagesSquare size={24} /></span>
                <h2 id="modal-title">Тред</h2>
                <p className="modal-subtitle thread-subtitle">{threadTitle}</p>
                {threadLoading ? (
                  <div className="members-loading"><RefreshCw size={18} className="spin-icon" />Загружаем обсуждение…</div>
                ) : (
                  <div className="thread-messages">
                    {threadMessages.map((item) => (
                      <div className={`direct-message ${item.from === 'me' ? 'from-me' : 'from-them'}`} key={item.id}>
                        <div className="message-bubble">
                          {item.sender && <strong>{item.sender}</strong>}
                          {item.text && <p>{item.text}</p>}
                          {item.attachments?.map((file, fileIndex) => (
                            <span className="attachment-chip" key={`${file.name}-${fileIndex}`}><FileText size={16} /><span><strong>{file.name}</strong>{file.size ? <small>{formatBytes(file.size)}</small> : null}</span></span>
                          ))}
                          <span className="message-meta">{item.time}{item.from === 'me' && <CheckCheck size={13} />}</span>
                        </div>
                      </div>
                    ))}
                    {threadMessages.length === 0 && <div className="members-loading">В треде пока нет ответов</div>}
                  </div>
                )}
                <div className="read-only-note thread-note"><Lock size={15} /><span>Ответить можно в веб-клиенте Телемоста.</span><a href="https://telemost.yandex.ru/" target="_blank" rel="noreferrer">Открыть<ArrowUpRight size={14} /></a></div>
                <div className="modal-actions"><button className="primary-button" onClick={() => setModal(null)}>Закрыть</button></div>
              </>
            )}
            {modal === 'help' && (
              <><span className="modal-icon"><Headphones size={24} /></span><h2 id="modal-title">Как мы можем помочь?</h2><p className="modal-subtitle">Быстрые ответы и полезные советы</p><div className="help-options"><button onClick={() => setToast('Открыт раздел «Первые шаги»')}><Video size={20} /><span><strong>Первые шаги</strong><small>Как создать встречу и пригласить команду</small></span><ChevronRight size={18} /></button><button onClick={() => setToast('Открыт раздел «Настройка оборудования»')}><Headphones size={20} /><span><strong>Настройка оборудования</strong><small>Камера, микрофон и качество связи</small></span><ChevronRight size={18} /></button></div><div className="shortcut-note"><span>Показать поиск</span><kbd>/</kbd></div><div className="unofficial-note"><ShieldCheck size={16} /><span><strong>Неофициальный клиент.</strong> Независимая обёртка вокруг веб-Телемоста с открытым кодом. Не связан с Яндексом и не поддерживается им; товарные знаки принадлежат Яндексу. Вход выполняется только на официальных страницах Яндекса.</span></div></>
            )}
          </section>
        </div>
      )}

      {callTitle && <CallScreen title={callTitle} cameraInitiallyEnabled={cameraEnabled} micInitiallyEnabled={micEnabled} onEnd={() => { setCallTitle(null); setToast('Встреча завершена'); }} onNotify={setToast} />}
      {meetingRoom && <MeetingRoom url={meetingRoom.url} title={meetingRoom.title} onEnd={() => { setMeetingRoom(null); setToast('Встреча завершена'); }} onBrowser={openInBrowser} onNotify={setToast} />}
      {toast && <div className="toast" role="status"><CheckCircle2 size={19} />{toast}</div>}
    </div>
  );
}

function CallScreen({ title, cameraInitiallyEnabled, micInitiallyEnabled, onEnd, onNotify }: { title: string; cameraInitiallyEnabled: boolean; micInitiallyEnabled: boolean; onEnd: () => void; onNotify: (message: string) => void }) {
  const [micOn, setMicOn] = useState(micInitiallyEnabled);
  const [cameraOn, setCameraOn] = useState(cameraInitiallyEnabled);
  const [sharing, setSharing] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState([{ author: 'Максим Волков', text: 'Всем привет! Сейчас подключатся остальные.', time: '12:31' }]);
  const callPeople = [currentUser, contacts[0], contacts[1], contacts[2]];

  useEffect(() => {
    const interval = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const time = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;

  function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!message.trim()) return;
    setMessages([...messages, { author: 'Вы', text: message.trim(), time: 'сейчас' }]);
    setMessage('');
  }

  return (
    <section className="call-screen" aria-label={`Встреча: ${title}`}>
      <header className="call-header"><Logo inverse /><div className="call-title"><strong>{title}</strong><span><Lock size={12} />Защищённое соединение</span></div><div className="call-header-right"><span className="call-time">{time}</span><button className="call-top-button" onClick={() => onNotify('Ссылка на встречу скопирована')}><Copy size={17} /><span>Пригласить</span></button></div></header>
      <div className={`call-body ${chatOpen || peopleOpen ? 'with-panel' : ''}`}>
        <div className={`call-stage ${sharing ? 'sharing-active' : ''}`}>
          {sharing && <div className="shared-screen"><div className="slide-brand"><span className="logo-mark"><Video size={20} /></span>Телемост</div><div className="slide-content"><span>ПРОДУКТОВАЯ СИНХРОНИЗАЦИЯ</span><h2>Планируем следующий спринт</h2><p>Главные цели, задачи команды и ожидаемые результаты</p><div className="slide-stats"><div><strong>12</strong><span>задач в работе</span></div><div><strong>4</strong><span>готовы к запуску</span></div><div><strong>86%</strong><span>прогресс спринта</span></div></div></div><div className="sharing-label"><MonitorUp size={15} />Вы демонстрируете экран</div></div>}
          <div className="participant-grid">
            {callPeople.map((person, index) => (
              <div className={`participant-tile tile-${index} ${index === 1 && !sharing ? 'speaking' : ''}`} key={person.name}>
                <div className="participant-center"><Avatar person={person} size="call" />{index === 0 && !cameraOn && <span className="camera-off-label"><VideoOff size={14} />Камера выключена</span>}</div>
                <div className="participant-name"><span>{index === 0 ? 'Вы' : person.name}</span>{index === 0 && !micOn ? <MicOff size={15} /> : <Mic size={15} />}</div>
                {index === 1 && !sharing && <span className="speaking-indicator"><span /><span /><span /></span>}
              </div>
            ))}
          </div>
        </div>
        {(chatOpen || peopleOpen) && (
          <aside className="call-panel">
            <div className="call-panel-header"><h2>{chatOpen ? 'Чат встречи' : 'Участники'}<span>{chatOpen ? messages.length : callPeople.length}</span></h2><button className="icon-button" aria-label="Закрыть панель" onClick={() => { setChatOpen(false); setPeopleOpen(false); }}><X size={20} /></button></div>
            {chatOpen ? <><div className="chat-messages"><div className="chat-date">Сегодня</div>{messages.map((item, index) => <div className={`chat-message ${item.author === 'Вы' ? 'own-message' : ''}`} key={index}><div><strong>{item.author}</strong><small>{item.time}</small></div><p>{item.text}</p></div>)}</div><form className="chat-form" onSubmit={sendMessage}><button type="button" aria-label="Прикрепить файл" onClick={() => onNotify('Выберите файл для отправки')}><Paperclip size={18} /></button><input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Сообщение" /><button className="send-button" aria-label="Отправить сообщение"><Send size={17} /></button></form></> : <div className="call-people-list">{callPeople.map((person, index) => <div key={person.name}><Avatar person={person} /><span><strong>{index === 0 ? `${person.name} (вы)` : person.name}</strong><small>{index === 0 ? 'Организатор' : person.role}</small></span>{index === 0 && !micOn ? <MicOff size={16} /> : <Mic size={16} />}</div>)}<button className="secondary-button" onClick={() => onNotify('Ссылка-приглашение скопирована')}><UserPlus size={17} />Пригласить участников</button></div>}
          </aside>
        )}
      </div>
      <footer className="call-controls">
        <div className="controls-dock">
          <button className={`call-control ${!micOn ? 'control-off' : ''}`} aria-label={micOn ? 'Выключить микрофон' : 'Включить микрофон'} onClick={() => setMicOn(!micOn)}>{micOn ? <Mic size={21} /> : <MicOff size={21} />}<span>Микрофон</span></button>
          <button className={`call-control ${!cameraOn ? 'control-off' : ''}`} aria-label={cameraOn ? 'Выключить камеру' : 'Включить камеру'} onClick={() => setCameraOn(!cameraOn)}>{cameraOn ? <Video size={21} /> : <VideoOff size={21} />}<span>Камера</span></button>
          <button className={`call-control ${sharing ? 'control-active' : ''}`} aria-label="Демонстрация экрана" onClick={() => setSharing(!sharing)}><MonitorUp size={21} /><span>Экран</span></button>
          <span className="controls-divider" />
          <button className={`call-control ${peopleOpen ? 'control-active' : ''}`} aria-label="Участники" onClick={() => { setPeopleOpen(!peopleOpen); setChatOpen(false); }}><Users size={21} /><span>Люди</span></button>
          <button className={`call-control ${chatOpen ? 'control-active' : ''}`} aria-label="Чат" onClick={() => { setChatOpen(!chatOpen); setPeopleOpen(false); }}><MessageCircle size={21} /><span>Чат</span></button>
          <button className="call-control" aria-label="Другие действия" onClick={() => onNotify('Качество соединения: отличное')}><MoreHorizontal size={21} /><span>Ещё</span></button>
          <button className="end-call" aria-label="Завершить встречу" onClick={onEnd}><PhoneOff size={22} /><span>Завершить</span></button>
        </div>
      </footer>
    </section>
  );
}

function MeetingRoom({ url, title, onEnd, onBrowser, onNotify }: { url: string; title: string; onEnd: () => void; onBrowser: (url: string) => void; onNotify: (message: string) => void }) {
  const webviewRef = useRef<HTMLElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const interval = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const view = webviewRef.current;
    if (!view) return;
    const onReady = () => setLoading(false);
    const onFail = (event: Event) => {
      const detail = event as Event & { errorCode?: number; isMainFrame?: boolean };
      if (detail.errorCode === -3 || detail.isMainFrame === false) return;
      setLoading(false);
      setFailed(true);
    };
    view.addEventListener('dom-ready', onReady);
    view.addEventListener('did-fail-load', onFail);
    return () => {
      view.removeEventListener('dom-ready', onReady);
      view.removeEventListener('did-fail-load', onFail);
    };
  }, [failed]);

  const time = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;

  return (
    <section className="meeting-room" aria-label={`Встреча: ${title}`}>
      <header className="meeting-room-header">
        <Logo inverse />
        <div className="meeting-room-title"><strong>{title}</strong><span><ShieldCheck size={12} />Официальный клиент Телемоста · внутри приложения</span></div>
        <div className="meeting-room-actions">
          <span className="call-time">{time}</span>
          <button className="call-top-button" onClick={() => { navigator.clipboard?.writeText(url).catch(() => undefined); onNotify('Ссылка на встречу скопирована'); }}><Copy size={17} /><span>Ссылка</span></button>
          <button className="call-top-button" onClick={() => onBrowser(url)}><Globe size={17} /><span>В браузере</span></button>
          <button className="end-call room-end" aria-label="Завершить встречу" onClick={onEnd}><PhoneOff size={20} /><span>Завершить</span></button>
        </div>
      </header>
      <div className="meeting-room-body">
        {failed ? (
          <div className="room-fallback">
            <span className="modal-icon"><VideoOff size={24} /></span>
            <h2>Не удалось загрузить встречу</h2>
            <p>Проверьте подключение к интернету. Можно повторить попытку или открыть встречу в браузере.</p>
            <div className="modal-actions">
              <button className="secondary-button" onClick={onEnd}><ArrowLeft size={17} />Вернуться</button>
              <button className="secondary-button" onClick={() => { setFailed(false); setLoading(true); }}><RefreshCw size={17} />Повторить</button>
              <button className="primary-button" onClick={() => onBrowser(url)}><Globe size={17} />Открыть в браузере</button>
            </div>
          </div>
        ) : (
          <>
            {loading && <div className="room-loading"><RefreshCw size={26} className="spin-icon" /><strong>Подключаемся к встрече…</strong><span>Загружаем официальный клиент Телемоста</span></div>}
            <webview ref={webviewRef} src={url} partition="persist:telemost" allowpopups useragent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36" className="meeting-webview" />
          </>
        )}
      </div>
      <footer className="meeting-room-footer"><ShieldCheck size={15} /><span>Камера, микрофон и демонстрация экрана работают внутри приложения. Вход Яндекса сохраняется между встречами.</span></footer>
    </section>
  );
}

type WebviewElement = HTMLElement & {
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  loadURL(url: string): Promise<void>;
  getURL(): string;
  insertCSS(css: string): Promise<string>;
  executeJavaScript(code: string): Promise<unknown>;
};

const TELEMOST_CLEAN_CSS = `
  [data-testid="orb-global-bar-service-list"],
  [data-testid="orb-global-bar-more-button"],
  [data-testid="orb-global-bar-monetization-item"],
  [data-testid="orb-global-bar-logo-link"] { display: none !important; }
`;
const TELEMOST_DETECT = `(() => {
  const host = location.hostname;
  const loggedOut = !!document.querySelector('[data-testid="orb-global-bar-login-button"]') || /Войдите в аккаунт/.test(document.body ? document.body.innerText : '');
  return { host, loggedOut };
})()`;

function WebShell({ onCustom, onNotify }: { onCustom: () => void; onNotify: (message: string) => void }) {
  const viewRef = useRef<WebviewElement | null>(null);
  const [url, setUrl] = useState('https://telemost.yandex.ru/');
  const [title, setTitle] = useState('Яндекс Телемост');
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [phase, setPhase] = useState<'checking' | 'gate' | 'auth' | 'app'>('checking');

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const refresh = () => {
      view.insertCSS(TELEMOST_CLEAN_CSS).catch(() => undefined);
      view.executeJavaScript(TELEMOST_DETECT).then((state) => {
        const s = state as { host: string; loggedOut: boolean };
        setLoading(false);
        if (/passport\./.test(s.host)) setPhase('auth');
        else if (s.loggedOut) setPhase('gate');
        else setPhase('app');
      }).catch(() => undefined);
    };
    const syncNav = () => { setCanBack(view.canGoBack()); setCanForward(view.canGoForward()); setUrl(view.getURL()); };
    const onStart = () => { setLoading(true); setFailed(false); };
    const onStop = () => { setLoading(false); syncNav(); refresh(); };
    const onReady = () => refresh();
    const onTitle = (event: Event) => { const next = (event as Event & { title?: string }).title; if (next) setTitle(next); };
    const onFail = (event: Event) => {
      const detail = event as Event & { errorCode?: number; isMainFrame?: boolean };
      if (detail.errorCode === -3 || detail.isMainFrame === false) return;
      setLoading(false);
      setFailed(true);
    };
    view.addEventListener('did-start-loading', onStart);
    view.addEventListener('did-stop-loading', onStop);
    view.addEventListener('dom-ready', onReady);
    view.addEventListener('page-title-updated', onTitle);
    view.addEventListener('did-navigate', syncNav);
    view.addEventListener('did-navigate-in-page', syncNav);
    view.addEventListener('did-fail-load', onFail);
    const poll = window.setInterval(refresh, 1500);
    return () => {
      window.clearInterval(poll);
      view.removeEventListener('did-start-loading', onStart);
      view.removeEventListener('did-stop-loading', onStop);
      view.removeEventListener('dom-ready', onReady);
      view.removeEventListener('page-title-updated', onTitle);
      view.removeEventListener('did-navigate', syncNav);
      view.removeEventListener('did-navigate-in-page', syncNav);
      view.removeEventListener('did-fail-load', onFail);
    };
  }, []);

  function startLogin() {
    setPhase('auth');
    const retpath = encodeURIComponent('https://telemost.yandex.ru/');
    void viewRef.current?.loadURL(`https://passport.yandex.ru/auth?mode=auth&retpath=${retpath}`);
  }

  return (
    <section className="web-shell" aria-label="Веб-Телемост">
      <header className="web-shell-header">
        <Logo />
        <span className="web-shell-divider" aria-hidden="true" />
        <div className="web-shell-nav">
          <button className="icon-button" aria-label="Назад" disabled={!canBack} onClick={() => viewRef.current?.goBack()}><ChevronLeft size={18} /></button>
          <button className="icon-button" aria-label="Вперёд" disabled={!canForward} onClick={() => viewRef.current?.goForward()}><ChevronRight size={18} /></button>
          <button className="icon-button" aria-label="Обновить" onClick={() => viewRef.current?.reload()}><RefreshCw size={16} className={loading ? 'spin-icon' : ''} /></button>
          <button className="icon-button" aria-label="На главную" onClick={() => viewRef.current?.loadURL('https://telemost.yandex.ru/')}><Home size={17} /></button>
        </div>
        <div className="web-shell-title"><strong>{title}</strong></div>
        <div className="web-shell-actions">
          {phase === 'auth' && <span className="web-shell-trust"><ShieldCheck size={14} /><span>Официальный вход Яндекса</span></span>}
          <button className="secondary-button web-shell-custom" onClick={onCustom}><MessagesSquare size={16} /><span>Наш интерфейс</span></button>
          <button className="icon-button" aria-label="Открыть в браузере" onClick={() => { void getDesktopBridge()?.openExternal(url); onNotify('Открыто в браузере'); }}><Globe size={18} /></button>
        </div>
      </header>
      <div className="web-shell-body">
        <webview ref={viewRef} src="https://telemost.yandex.ru/" partition="persist:telemost" allowpopups useragent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36" className="web-shell-webview" />
        {loading && !failed && phase !== 'gate' && <div className="web-shell-loading"><RefreshCw size={24} className="spin-icon" /><strong>Загружаем Телемост…</strong><span>Официальный веб-клиент: чаты, звонки и встречи</span></div>}
        {phase === 'gate' && !failed && (
          <div className="web-gate">
            <div className="web-gate-card">
              <Logo />
              <h2>Вход в Телемост</h2>
              <p>Авторизуйтесь через Яндекс ID, чтобы открыть чаты, звонки и встречи. После входа останется только функционал Телемоста — без Почты и Диска.</p>
              <button className="primary-button web-gate-login" onClick={startLogin}><Lock size={17} />Войти через Яндекс ID</button>
              <span className="web-gate-note"><ShieldCheck size={14} />Пароль вводится только на официальной странице Яндекса — приложение его не видит.</span>
            </div>
          </div>
        )}
        {failed && (
          <div className="web-shell-fallback">
            <span className="modal-icon"><VideoOff size={24} /></span>
            <h2>Не удалось загрузить Телемост</h2>
            <p>Проверьте подключение к интернету и повторите попытку.</p>
            <div className="modal-actions">
              <button className="secondary-button" onClick={onCustom}><MessagesSquare size={16} />Наш интерфейс</button>
              <button className="primary-button" onClick={() => { setFailed(false); setLoading(true); viewRef.current?.reload(); }}><RefreshCw size={16} />Повторить</button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default App;

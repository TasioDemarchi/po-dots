export interface ReminderSettings {
  enabled: boolean;
  from: string;
  until: string;
  lead: number;
}

export const defaultReminderSettings: ReminderSettings = { enabled: false, from: '08:00', until: '22:00', lead: 30 };
export const clockPattern = '^(?:[01]\\d|2[0-3]):[0-5]\\d$';

export const REMINDER_INBOX_PAGE = 25;

export interface ReminderInbox {
  count: number;
  items?: { id: number; text: string; createdAt: number }[];
}

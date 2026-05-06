import type { RecordingStatus } from './types';

export type TwentyListResponse<T extends string, TRow> = {
  data?: Partial<Record<T, TRow[]>>;
};

export type TwentyDetailResponse<TBody> = {
  data?: TBody;
  id?: string;
};

export type PersonNameRow = {
  firstName?: string;
  lastName?: string;
};

export type EmailsRow = {
  primaryEmail?: string;
  additionalEmails?: string[];
};

export type PersonRow = {
  name?: PersonNameRow;
  emails?: EmailsRow;
};

export type CalendarEventParticipantRow = {
  workspaceMemberId?: string;
  isOrganizer?: boolean;
  name?: string;
  handle?: string;
  email?: string;
  emails?: EmailsRow;
  person?: PersonRow;
};

export type CalendarChannelEventAssociationRow = {
  calendarChannelId?: string;
  calendarEventId?: string;
};

export type CalendarChannelRow = {
  connectedAccountId?: string;
};

export type ConnectedAccountRow = {
  accountOwnerId?: string;
};

export type WorkspaceMemberRow = {
  name?: PersonNameRow;
};

export type RecordingStatusRow = {
  id?: string;
  status?: RecordingStatus | null;
};

export type RecordingIdRow = {
  id?: string;
};

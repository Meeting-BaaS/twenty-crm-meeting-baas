import axios from 'axios';
import type { MeetingPlatform, SyncResult } from './types';
import { buildRestUrl, getApiToken } from './utils';
import { upsertRecording } from './recording-repository';
import type {
  CalendarEventParticipantRow,
  TwentyListResponse,
} from './twenty-rest-types';

const authHeaders = () => ({ Authorization: `Bearer ${getApiToken()}` });

type CalendarParticipantDetails = {
  names: string[];
  emails: string[];
};

const uniqueStrings = (values: string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const rawValue of values) {
    const value = rawValue.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
};

const joinMultiValueField = (values: string[]): string | undefined => {
  const unique = uniqueStrings(values);
  return unique.length > 0 ? unique.join('\n') : undefined;
};

const isEmailLike = (value: string): boolean => value.includes('@');

const extractParticipantNames = (
  participant: CalendarEventParticipantRow,
): string[] => {
  const names: string[] = [];
  if (typeof participant.name === 'string' && !isEmailLike(participant.name)) {
    names.push(participant.name);
  }
  if (typeof participant.handle === 'string' && !isEmailLike(participant.handle)) {
    names.push(participant.handle);
  }
  const firstName = participant.person?.name?.firstName ?? '';
  const lastName = participant.person?.name?.lastName ?? '';
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
  if (fullName) names.push(fullName);
  return uniqueStrings(names);
};

const extractParticipantEmails = (
  participant: CalendarEventParticipantRow,
): string[] => {
  const emails: string[] = [];
  if (typeof participant.email === 'string') emails.push(participant.email);
  if (typeof participant.name === 'string' && isEmailLike(participant.name)) {
    emails.push(participant.name);
  }
  if (typeof participant.handle === 'string' && isEmailLike(participant.handle)) {
    emails.push(participant.handle);
  }
  if (participant.emails?.primaryEmail) emails.push(participant.emails.primaryEmail);
  if (Array.isArray(participant.emails?.additionalEmails)) {
    emails.push(...participant.emails.additionalEmails);
  }
  if (participant.person?.emails?.primaryEmail) {
    emails.push(participant.person.emails.primaryEmail);
  }
  if (Array.isArray(participant.person?.emails?.additionalEmails)) {
    emails.push(...participant.person.emails.additionalEmails);
  }
  return uniqueStrings(emails);
};

const fetchCalendarParticipantDetails = async (
  calendarEventId: string,
): Promise<CalendarParticipantDetails> => {
  try {
    const url = buildRestUrl('calendarEventParticipants', {
      filter: { calendarEventId: { eq: calendarEventId } },
      limit: 50,
    });
    const response = await axios.get<
      TwentyListResponse<'calendarEventParticipants', CalendarEventParticipantRow>
    >(url, { headers: authHeaders() });
    const participants = response.data?.data?.calendarEventParticipants ?? [];

    return {
      names: uniqueStrings(participants.flatMap(extractParticipantNames)),
      emails: uniqueStrings(participants.flatMap(extractParticipantEmails)),
    };
  } catch {
    return { names: [], emails: [] };
  }
};

export const syncBotRecording = async (
  recordingData: {
    botId: string;
    title: string;
    date: string;
    duration: number;
    transcript: string;
    summary?: string;
    meetingUrl: string;
    platform: MeetingPlatform;
    participantNames: string[];
    calendarEventId?: string;
    workspaceMemberId?: string;
  },
  result: SyncResult,
): Promise<string | null> => {
  try {
    const durationMinutes = Math.round(recordingData.duration / 60);
    const calendarParticipants = recordingData.calendarEventId
      ? await fetchCalendarParticipantDetails(recordingData.calendarEventId)
      : { names: [], emails: [] };
    const participantNames = joinMultiValueField([
      ...recordingData.participantNames,
      ...calendarParticipants.names,
    ]);
    const participantEmails = joinMultiValueField(calendarParticipants.emails);

    const recordingId = await upsertRecording({
      botId: recordingData.botId,
      name: recordingData.title,
      date: recordingData.date,
      duration: durationMinutes,
      platform: recordingData.platform,
      status: 'COMPLETED',
      meetingUrl: recordingData.meetingUrl
        ? {
            primaryLinkLabel: 'Join Meeting',
            primaryLinkUrl: recordingData.meetingUrl,
            secondaryLinks: null,
          }
        : null,
      transcript: recordingData.transcript,
      summary: recordingData.summary,
      participantNames,
      participantEmails,
      calendarEventId: recordingData.calendarEventId,
      workspaceMemberId: recordingData.workspaceMemberId,
    });

    if (recordingId) {
      result.recordingsCreated++;
    }
    result.recordingsProcessed++;

    return recordingId;
  } catch (error) {
    let errorMessage: string;
    if (axios.isAxiosError(error) && error.response) {
      errorMessage = `${error.response.status}: ${JSON.stringify(error.response.data)}`;
    } else {
      errorMessage = error instanceof Error ? error.message : String(error);
    }
    result.errors.push({ botId: recordingData.botId, error: errorMessage });
    console.error(`Error syncing recording ${recordingData.botId}: ${errorMessage}`);
    return null;
  }
};

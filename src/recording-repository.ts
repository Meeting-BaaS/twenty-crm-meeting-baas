import axios from 'axios';
import type { RecordingStatus, RecordingUpsertInput } from './types';
import { getRestApiUrl, restHeaders } from './utils';
import { connectionNodes, getCoreClient } from './twenty-core-client';

type CreateRecordingResponse = {
  data?: {
    createRecording?: { id?: string };
    recording?: { id?: string };
    id?: string;
  };
  createRecording?: { id?: string };
  recording?: { id?: string };
  id?: string;
};

export const checkIfRecordingExistsForEvent = async (
  calendarEventId: string,
): Promise<boolean> => {
  try {
    const client = getCoreClient();
    const { recordings } = await client.query({
      recordings: {
        __args: {
          first: 1,
          filter: { calendarEventId: { eq: calendarEventId } },
        },
        edges: { node: { id: true } },
      },
    });
    return connectionNodes(recordings?.edges).length > 0;
  } catch {
    return false;
  }
};

export const checkIfActiveRecordingExistsForEvent = async (
  calendarEventId: string,
): Promise<boolean> => {
  try {
    const client = getCoreClient();
    const { recordings } = await client.query({
      recordings: {
        __args: {
          first: 1,
          filter: {
            calendarEventId: { eq: calendarEventId },
            status: { neq: 'FAILED' },
          },
        },
        edges: { node: { id: true } },
      },
    });
    return connectionNodes(recordings?.edges).length > 0;
  } catch {
    return false;
  }
};

export const checkIfScheduledRecordingExistsForEvent = async (
  calendarEventId: string,
): Promise<boolean> => {
  try {
    const client = getCoreClient();
    const { recordings } = await client.query({
      recordings: {
        __args: {
          first: 10,
          filter: {
            calendarEventId: { eq: calendarEventId },
            status: { neq: 'FAILED' },
          },
        },
        edges: { node: { status: true } },
      },
    });
    return connectionNodes(recordings?.edges).some(
      (recording) => recording.status !== 'PENDING_SCHEDULE',
    );
  } catch {
    return false;
  }
};

export const getRecordingStatusByCalendarEvent = async (
  calendarEventId: string,
): Promise<RecordingStatus | null> => {
  try {
    const client = getCoreClient();
    const { recordings } = await client.query({
      recordings: {
        __args: {
          first: 1,
          filter: {
            calendarEventId: { eq: calendarEventId },
            status: { neq: 'FAILED' },
          },
        },
        edges: { node: { status: true } },
      },
    });
    return connectionNodes(recordings?.edges)[0]?.status as RecordingStatus | null;
  } catch {
    return null;
  }
};

export const checkIfRecordingExists = async (botId: string): Promise<string | null> => {
  try {
    const client = getCoreClient();
    const { recordings } = await client.query({
      recordings: {
        __args: {
          first: 1,
          filter: { botId: { eq: botId } },
        },
        edges: { node: { id: true } },
      },
    });
    return connectionNodes(recordings?.edges)[0]?.id ?? null;
  } catch {
    return null;
  }
};

const findPendingRecordingIdByCalendarEvent = async (
  calendarEventId: string,
): Promise<string | null> => {
  const client = getCoreClient();
  const { recordings } = await client.query({
    recordings: {
      __args: {
        first: 1,
        filter: {
          calendarEventId: { eq: calendarEventId },
          status: { eq: 'PENDING_SCHEDULE' },
        },
      },
      edges: { node: { id: true } },
    },
  });
  return connectionNodes(recordings?.edges)[0]?.id ?? null;
};

export const upsertRecordingStatus = async (
  recordingId: string,
  status: RecordingStatus,
): Promise<void> => {
  const client = getCoreClient();
  await client.mutation({
    updateRecording: {
      __args: {
        id: recordingId,
        data: { status },
      },
      id: true,
    },
  });
};

export const upsertRecordingSummary = async (
  recordingId: string,
  summary: string,
): Promise<void> => {
  const client = getCoreClient();
  await client.mutation({
    updateRecording: {
      __args: {
        id: recordingId,
        data: { summary },
      },
      id: true,
    },
  });
};

export const upsertRecording = async (
  opts: RecordingUpsertInput,
): Promise<string | null> => {
  const normalizedBotId = opts.botId.trim();
  let existingId: string | null = null;

  if (normalizedBotId) {
    existingId = await checkIfRecordingExists(normalizedBotId);
  }

  if (!existingId && opts.calendarEventId) {
    existingId = await findPendingRecordingIdByCalendarEvent(opts.calendarEventId);
  }

  const data: Record<string, unknown> = {
    name: opts.name,
    botId: normalizedBotId,
    date: opts.date || null,
    duration: opts.duration,
    platform: opts.platform,
    status: opts.status,
    transcript: opts.transcript,
  };
  if (opts.summary) data.summary = opts.summary;
  if (opts.participantNames) data.participantNames = opts.participantNames;
  if (opts.participantEmails) data.participantEmails = opts.participantEmails;
  if (opts.meetingUrl) data.meetingUrl = opts.meetingUrl;
  if (opts.calendarEventId) data.calendarEventId = opts.calendarEventId;
  if (opts.workspaceMemberId) data.workspaceMemberId = opts.workspaceMemberId;

  if (existingId) {
    await axios({
      method: 'PATCH',
      headers: restHeaders(),
      url: `${getRestApiUrl()}/recordings/${existingId}`,
      data,
    });
    return existingId;
  }

  const response = await axios<CreateRecordingResponse>({
    method: 'POST',
    headers: restHeaders(),
    url: `${getRestApiUrl()}/recordings`,
    data,
  });
  const responseData = response.data;
  const inner = responseData?.data ?? responseData;
  const record = inner?.createRecording ?? inner?.recording ?? inner;
  const id = record?.id ?? null;
  return typeof id === 'string' ? id : null;
};

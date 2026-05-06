import {
  defineLogicFunction,
  type DatabaseEventPayload,
  type ObjectRecordUpdateEvent,
} from 'twenty-sdk/define';
import axios from 'axios';
import { createLogger } from '../logger';
import { RateLimitError } from '../meeting-baas-api-client';
import { checkIfScheduledRecordingExistsForEvent, detectPlatform } from '../twenty-sync-service';
import { buildRestUrl, getRestApiUrl, restHeaders } from '../utils';
import { tryAcquireEventScheduleLock } from './event-schedule-lock';
import { createPendingRecording, scheduleBot } from './schedule-bot';

const logger = createLogger('on-calendar-event-updated');

// Meeting BaaS enforces a 90-day limit on join_at for scheduled bots.
const MAX_SCHEDULE_AHEAD_MS = 90 * 24 * 60 * 60 * 1000;
// Meetings this close to start should be scheduled immediately instead of
// waiting for the 5-minute cron, otherwise they can be missed.
const URGENT_SCHEDULE_WINDOW_MS = 10 * 60 * 1000;

// Find a PENDING_SCHEDULE recording for this event and update it with fresh data.
// Returns the recording ID if found and updated, null otherwise.
const findAndRefreshPendingRecording = async (
  calendarEventId: string,
  conferenceUrl: string,
  startsAt: string,
  title?: string,
): Promise<string | null> => {
  try {
    const url = buildRestUrl('recordings', {
      filter: {
        calendarEventId: { eq: calendarEventId },
        status: { eq: 'PENDING_SCHEDULE' },
      },
      limit: 1,
    });
    const response = await axios.get(url, { headers: restHeaders() });
    const recordings: Record<string, unknown>[] =
      response.data?.data?.recordings ?? [];
    const pending = recordings[0];
    if (!pending?.id) return null;

    const recordingId = pending.id as string;
    await axios({
      method: 'PATCH',
      headers: restHeaders(),
      url: `${getRestApiUrl()}/recordings/${recordingId}`,
      data: {
        date: startsAt,
        name: title ? `Pending: ${title}` : `Pending schedule: ${calendarEventId}`,
        platform: detectPlatform(conferenceUrl),
        meetingUrl: {
          primaryLinkLabel: 'Join Meeting',
          primaryLinkUrl: conferenceUrl,
          secondaryLinks: null,
        },
      },
    });

    return recordingId;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`[on-calendar-event-updated] failed to refresh pending recording: ${msg}`);
    return null;
  }
};

type CalendarEvent = {
  conferenceLink?: {
    primaryLinkUrl?: string;
  };
  startsAt?: string;
  title?: string;
};

type CalendarEventUpdatedEvent = DatabaseEventPayload<
  ObjectRecordUpdateEvent<CalendarEvent>
>;

const handler = async (
  event: CalendarEventUpdatedEvent,
): Promise<object | undefined> => {
  const { properties, recordId } = event;
  const conferenceLink = properties.after?.conferenceLink?.primaryLinkUrl;
  const startsAt = properties.after?.startsAt;
  const title = properties.after?.title;

  if (!conferenceLink) {
    return { skipped: true, reason: 'no conference link after update' };
  }

  if (!startsAt) {
    return { skipped: true, reason: 'no start time' };
  }

  // Skip past events
  const eventTime = new Date(startsAt).getTime();
  if (eventTime < Date.now()) {
    return { skipped: true, reason: 'event in the past' };
  }

  // Check if a SCHEDULED/COMPLETED/IN_PROGRESS recording already exists — if so,
  // we can't change anything (bot is already on Meeting BaaS).
  const alreadyScheduled = await checkIfScheduledRecordingExistsForEvent(recordId);
  if (alreadyScheduled) {
    return { skipped: true, reason: 'scheduled recording already exists for this calendar event' };
  }

  // If a PENDING_SCHEDULE recording exists, refresh it with the updated event data
  // so the cron processor uses the current time/URL/title.
  const pendingId = await findAndRefreshPendingRecording(recordId, conferenceLink, startsAt, title);
  if (pendingId) {
    const millisUntilStart = eventTime - Date.now();
    if (millisUntilStart > URGENT_SCHEDULE_WINDOW_MS) {
      console.error(`[on-calendar-event-updated] refreshed PENDING_SCHEDULE ${pendingId} with updated event data`);
      return { refreshed: true, pendingId, calendarEventId: recordId };
    }

    console.error(
      `[on-calendar-event-updated] urgent event (${Math.round(millisUntilStart / 1000)}s to start), scheduling immediately`,
    );
    const lock = await tryAcquireEventScheduleLock(recordId);
    if (!lock) {
      return {
        refreshed: true,
        pendingId,
        calendarEventId: recordId,
        reason: 'urgent scheduling already in progress',
      };
    }

    try {
      const alreadyScheduled = await checkIfScheduledRecordingExistsForEvent(recordId);
      if (alreadyScheduled) {
        return {
          skipped: true,
          pendingId,
          reason: 'scheduled recording already exists for this calendar event',
        };
      }

      try {
        const botId = await scheduleBot(recordId, conferenceLink, startsAt, title);
        if (botId) {
          return { scheduled: true, botId, pendingId, calendarEventId: recordId };
        }
        return { refreshed: true, pendingId, reason: 'no qualifying members', calendarEventId: recordId };
      } catch (error) {
        if (error instanceof RateLimitError) {
          return {
            deferred: true,
            pendingId,
            calendarEventId: recordId,
            retryAfterSeconds: error.retryAfterSeconds,
          };
        }

        const msg = error instanceof Error ? error.message : String(error);
        logger.warn(`Failed to immediately schedule urgent updated event ${recordId}: ${msg}`);
        return {
          refreshed: true,
          pendingId,
          calendarEventId: recordId,
          error: msg,
        };
      }
    } finally {
      await lock.release();
    }
  }

  // Events beyond 90 days: only create PENDING_SCHEDULE
  if (eventTime > Date.now() + MAX_SCHEDULE_AHEAD_MS) {
    const recordingId = await createPendingRecording(recordId, {
      conferenceUrl: conferenceLink,
      startsAt,
      title,
    });
    return { queued: true, recordingId, calendarEventId: recordId };
  }

  // Create PENDING_SCHEDULE immediately. The cron will perform scheduling in a
  // serialized, locked batch instead of fanning out one API call per trigger.
  const recordingId = await createPendingRecording(recordId, {
    conferenceUrl: conferenceLink,
    startsAt,
    title,
  });

  const millisUntilStart = eventTime - Date.now();
  if (millisUntilStart > URGENT_SCHEDULE_WINDOW_MS) {
    return { queued: true, recordingId, calendarEventId: recordId };
  }

  console.error(
    `[on-calendar-event-updated] urgent event (${Math.round(millisUntilStart / 1000)}s to start), scheduling immediately`,
  );
  const lock = await tryAcquireEventScheduleLock(recordId);
  if (!lock) {
    return {
      queued: true,
      recordingId,
      calendarEventId: recordId,
      reason: 'urgent scheduling already in progress',
    };
  }

  try {
    const alreadyScheduled = await checkIfScheduledRecordingExistsForEvent(recordId);
    if (alreadyScheduled) {
      return {
        skipped: true,
        recordingId,
        reason: 'scheduled recording already exists for this calendar event',
      };
    }

    try {
      const botId = await scheduleBot(recordId, conferenceLink, startsAt, title);
      if (botId) {
        return { scheduled: true, botId, recordingId, calendarEventId: recordId };
      }

      return { queued: true, recordingId, reason: 'no qualifying members', calendarEventId: recordId };
    } catch (error) {
      if (error instanceof RateLimitError) {
        return {
          deferred: true,
          recordingId,
          calendarEventId: recordId,
          retryAfterSeconds: error.retryAfterSeconds,
        };
      }

      const msg = error instanceof Error ? error.message : String(error);
      logger.warn(`Failed to immediately schedule urgent updated event ${recordId}: ${msg}`);
      return { queued: true, recordingId, calendarEventId: recordId, error: msg };
    }
  } finally {
    await lock.release();
  }
};

export default defineLogicFunction({
  universalIdentifier: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
  name: 'on-calendar-event-updated',
  description: 'Schedules a Meeting BaaS bot when a calendar event gains a conference link',
  timeoutSeconds: 30,
  handler,
  databaseEventTriggerSettings: {
    eventName: 'calendarEvent.updated',
  },
});

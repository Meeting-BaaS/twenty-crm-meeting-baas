import {
  defineLogicFunction,
  type DatabaseEventPayload,
  type ObjectRecordCreateEvent,
} from 'twenty-sdk/define';
import { createLogger } from '../logger';
import { RateLimitError } from '../meeting-baas-api-client';
import {
  checkIfActiveRecordingExistsForEvent,
  checkIfScheduledRecordingExistsForEvent,
} from '../twenty-sync-service';
import { tryAcquireEventScheduleLock } from './event-schedule-lock';
import { createPendingRecording, scheduleBot } from './schedule-bot';

const logger = createLogger('on-calendar-event-created');

// Meeting BaaS enforces a 90-day limit on join_at for scheduled bots.
const MAX_SCHEDULE_AHEAD_MS = 90 * 24 * 60 * 60 * 1000;
// Meetings this close to start should be scheduled immediately instead of
// waiting for the 5-minute cron, otherwise they can be missed.
const URGENT_SCHEDULE_WINDOW_MS = 10 * 60 * 1000;

type CalendarEvent = {
  conferenceLink?: {
    primaryLinkUrl?: string;
  };
  startsAt?: string;
  title?: string;
};

type CalendarEventCreatedEvent = DatabaseEventPayload<
  ObjectRecordCreateEvent<CalendarEvent>
>;

const handler = async (
  event: CalendarEventCreatedEvent,
): Promise<object | undefined> => {
  const { properties, recordId } = event;
  const conferenceLink = properties.after?.conferenceLink?.primaryLinkUrl;
  const startsAt = properties.after?.startsAt;
  const title = properties.after?.title;

  console.error(`[on-calendar-event-created] recordId=${recordId} conferenceLink=${conferenceLink} startsAt=${startsAt} title=${title}`);

  if (!conferenceLink) {
    console.error(`[on-calendar-event-created] EXIT: no conference link`);
    return { skipped: true, reason: 'no conference link' };
  }

  if (!startsAt) {
    console.error(`[on-calendar-event-created] EXIT: no start time`);
    return { skipped: true, reason: 'no start time' };
  }

  // Skip past events
  const eventTime = new Date(startsAt).getTime();
  if (eventTime < Date.now()) {
    console.error(`[on-calendar-event-created] EXIT: event in the past`);
    return { skipped: true, reason: 'event in the past' };
  }

  // Dedup: skip if an active (non-FAILED) recording already exists for this event
  const alreadyExists = await checkIfActiveRecordingExistsForEvent(recordId);
  if (alreadyExists) {
    console.error(`[on-calendar-event-created] EXIT: active recording already exists`);
    return { skipped: true, reason: 'active recording already exists for this calendar event' };
  }

  // Events beyond 90 days: only create PENDING_SCHEDULE — cron picks up later
  if (eventTime > Date.now() + MAX_SCHEDULE_AHEAD_MS) {
    console.error(`[on-calendar-event-created] event >90 days out, creating PENDING_SCHEDULE`);
    const recordingId = await createPendingRecording(recordId, {
      conferenceUrl: conferenceLink,
      startsAt,
      title,
    });
    return { queued: true, recordingId, calendarEventId: recordId };
  }

  // Step 1: Create PENDING_SCHEDULE immediately (guaranteed fast, no external API).
  // This ensures the event is captured and the cron will schedule it in a
  // serialized, locked batch instead of fanning out one API call per trigger.
  const recordingId = await createPendingRecording(recordId, {
    conferenceUrl: conferenceLink,
    startsAt,
    title,
  });

  // Urgent meetings should still schedule immediately so they don't miss the
  // next cron tick. Keep the pending row as a fallback if scheduling fails.
  const millisUntilStart = eventTime - Date.now();
  if (millisUntilStart > URGENT_SCHEDULE_WINDOW_MS) {
    return { queued: true, recordingId, calendarEventId: recordId };
  }

  console.error(
    `[on-calendar-event-created] urgent event (${Math.round(millisUntilStart / 1000)}s to start), scheduling immediately`,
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
      logger.warn(`Failed to immediately schedule urgent event ${recordId}: ${msg}`);
      return {
        queued: true,
        recordingId,
        calendarEventId: recordId,
        error: msg,
      };
    }
  } finally {
    await lock.release();
  }
};

export default defineLogicFunction({
  universalIdentifier: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  name: 'on-calendar-event-created',
  description: 'Schedules a Meeting BaaS bot when a calendar event with a conference link is created',
  timeoutSeconds: 30,
  handler,
  databaseEventTriggerSettings: {
    eventName: 'calendarEvent.created',
  },
});

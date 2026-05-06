import axios from 'axios';
import { defineLogicFunction } from 'twenty-sdk/define';
import { MeetingBaasApiClient } from '../meeting-baas-api-client';
import {
  resolveCalendarEventOwner,
  checkIfActiveRecordingExistsForEvent,
  upsertRecording,
  detectPlatform,
} from '../twenty-sync-service';
import { createLogger } from '../logger';
import {
  type RecordingPreference,
  resolveEffectiveRecordingPreference,
} from '../recording-preferences';
import { buildRestUrl, restHeaders } from '../utils';
import { getMeetingBaasCallbackUrl } from '../workspace-webhook-url';

const logger = createLogger('batch-schedule-bots');
type BatchScheduledBotItem = Parameters<
  MeetingBaasApiClient['batchCreateScheduledBots']
>[0][number];

// Max events to inspect per invocation (logic function has a 60s timeout)
const MAX_EVENTS_PER_RUN = 200;
// SDK batch endpoint supports up to 100 items
const BATCH_SIZE = 100;

type ConferenceLink = {
  primaryLinkUrl?: string;
  primaryLinkLabel?: string;
  secondaryLinks?: unknown[];
};

type CalendarEvent = {
  id: string;
  conferenceUrl?: string;
  startsAt?: string;
  title?: string;
};

type BatchScheduleRequest = {
  events?: CalendarEvent[];
  hasMore?: boolean;
};

type BatchResult = {
  scheduled: number;
  skipped: number;
  errors: string[];
  hasMore: boolean;
};

const fetchWorkspaceMemberPreference = async (
  workspaceMemberId: string,
): Promise<RecordingPreference | null | undefined> => {
  try {
    const response = await axios.get(
      buildRestUrl(`workspaceMembers/${workspaceMemberId}`),
      { headers: restHeaders() },
    );
    const body = response.data?.data ?? response.data;
    const memberData = body?.workspaceMember ?? body;
    return (memberData?.recordingPreference as RecordingPreference | null) ?? null;
  } catch {
    return undefined;
  }
};

const isOrganizer = async (
  calendarEventId: string,
  workspaceMemberId: string,
): Promise<boolean> => {
  try {
    const url = buildRestUrl('calendarEventParticipants', {
      filter: { calendarEventId: { eq: calendarEventId } },
      limit: 50,
    });
    const response = await axios.get(url, { headers: restHeaders() });
    const participants: Record<string, unknown>[] =
      response.data?.data?.calendarEventParticipants ?? [];
    return participants.some(
      (p) => p.isOrganizer === true && p.workspaceMemberId === workspaceMemberId,
    );
  } catch {
    return false;
  }
};

// Paginate through future calendar events with conference links.
// Uses the caller's auth headers (user token) because the calendarEvent query
// hook blocks app tokens — only user/apiKey tokens pass the visibility check.
const fetchFutureCalendarEvents = async (
  maxEvents: number,
  callerAuthHeaders: Record<string, string>,
): Promise<{ events: CalendarEvent[]; hasMore: boolean }> => {
  const now = new Date().toISOString();
  const events: CalendarEvent[] = [];
  let cursor: string | undefined;

  while (events.length < maxEvents) {
    const pageSize = Math.min(20, maxEvents - events.length);
    const url = buildRestUrl('calendarEvents', {
      filter: { startsAt: { gte: now } },
      limit: pageSize,
      cursor,
    });

    let page: Record<string, unknown>[];
    try {
      const response = await axios.get(url, { headers: callerAuthHeaders });
      page = response.data?.data?.calendarEvents ?? [];
    } catch (error) {
      if (axios.isAxiosError(error) && error.response) {
        logger.error(`REST API error ${error.response.status}: ${JSON.stringify(error.response.data)}`);
      }
      throw error;
    }

    if (page.length === 0) break;

    for (const event of page) {
      const conferenceLink = event.conferenceLink as ConferenceLink | undefined;
      const conferenceUrl = conferenceLink?.primaryLinkUrl;
      if (conferenceUrl) {
        events.push({
          id: event.id as string,
          conferenceUrl,
          startsAt: event.startsAt as string | undefined,
          title: event.title as string | undefined,
        });
      }
    }

    // If we got fewer results than the page size, there are no more pages
    if (page.length < pageSize) break;

    cursor = page[page.length - 1].id as string;
  }

  return { events, hasMore: events.length >= maxEvents };
};

export default defineLogicFunction({
  universalIdentifier: 'a7d3e1f2-8b4c-4d5e-9f6a-1c2d3e4f5a6b',
  name: 'batch-schedule-bots',
  description:
    'Schedules bots for all existing future calendar events. Call after enabling recording to catch events that were already synced.',
  timeoutSeconds: 60,
  httpRouteTriggerSettings: {
    path: '/batch-schedule-bots',
    httpMethod: 'POST',
    isAuthRequired: true,
    forwardedRequestHeaders: ['authorization'],
  },
  handler: async (
    event: { headers?: Record<string, string>; body?: BatchScheduleRequest | string | null | undefined },
  ): Promise<BatchResult> => {
    const result: BatchResult = { scheduled: 0, skipped: 0, errors: [], hasMore: false };

    const apiKey = process.env.MEETING_BAAS_API_KEY;
    const workspacePreference = process.env.RECORDING_PREFERENCE;
    if (!apiKey) {
      result.errors.push('MEETING_BAAS_API_KEY not configured');
      return result;
    }

    const callbackUrl = getMeetingBaasCallbackUrl();
    if (!callbackUrl) {
      result.errors.push('WORKSPACE_WEBHOOK_BASE_URL not configured');
      return result;
    }

    let parsedBody: BatchScheduleRequest | undefined;
    if (typeof event?.body === 'string') {
      try {
        parsedBody = JSON.parse(event.body) as BatchScheduleRequest;
      } catch {
        result.errors.push('Invalid JSON body');
        return result;
      }
    } else {
      parsedBody = event?.body ?? undefined;
    }

    let events: CalendarEvent[] = [];

    if (parsedBody?.events?.length) {
      events = parsedBody.events;
      result.hasMore = parsedBody.hasMore ?? false;
      logger.debug(`received ${events.length} future events from client`);
    } else {
      // Use the caller's authorization header for calendarEvent queries (the app
      // token is blocked by Twenty's calendarEvent visibility query hook).
      const userAuth = event?.headers?.authorization;
      if (!userAuth) {
        result.errors.push('No authorization header forwarded — cannot query calendar events');
        return result;
      }
      const callerAuthHeaders: Record<string, string> = {
        Authorization: userAuth,
        'Content-Type': 'application/json',
      };

      // 1. Fetch future calendar events with conference links
      logger.debug('fetching future calendar events');
      const fetched = await fetchFutureCalendarEvents(MAX_EVENTS_PER_RUN, callerAuthHeaders);
      events = fetched.events;
      result.hasMore = fetched.hasMore;
      logger.debug(`found ${events.length} future events with conference links`);
    }

    if (events.length === 0) return result;

    // 2. Filter: dedup, resolve ownership, check preferences
    type QualifiedEvent = CalendarEvent & {
      workspaceMemberId: string;
    };
    const qualified: QualifiedEvent[] = [];

    // Cache preferences per workspace member to avoid redundant API calls
    const preferenceCache = new Map<string, RecordingPreference>();

    for (const event of events) {
      // Dedup: skip if an active (non-FAILED) recording already exists
      const exists = await checkIfActiveRecordingExistsForEvent(event.id);
      if (exists) {
        result.skipped++;
        continue;
      }

      // Resolve ownership
      const ownership = await resolveCalendarEventOwner(event.id);
      if (!ownership.workspaceMemberId) {
        result.skipped++;
        continue;
      }

      // Check preference (cached per workspace member)
      let preference = preferenceCache.get(ownership.workspaceMemberId);
      if (preference === undefined) {
        const preferenceOverride = await fetchWorkspaceMemberPreference(
          ownership.workspaceMemberId,
        );
        preference =
          preferenceOverride === undefined
            ? 'RECORD_NONE'
            : resolveEffectiveRecordingPreference(
                preferenceOverride,
                workspacePreference as RecordingPreference | null | undefined,
              );
        preferenceCache.set(ownership.workspaceMemberId, preference);
      }

      if (preference === 'RECORD_NONE') {
        result.skipped++;
        continue;
      }

      if (preference === 'RECORD_ORGANIZED') {
        const memberIsOrganizer = await isOrganizer(event.id, ownership.workspaceMemberId);
        if (!memberIsOrganizer) {
          result.skipped++;
          continue;
        }
      }

      qualified.push({ ...event, workspaceMemberId: ownership.workspaceMemberId });
    }

    logger.debug(`${qualified.length} events qualified, ${result.skipped} skipped`);

    if (qualified.length === 0) return result;

    // 3. Batch create scheduled bots
    const client = new MeetingBaasApiClient(apiKey);

    for (let i = 0; i < qualified.length; i += BATCH_SIZE) {
      const batch = qualified.slice(i, i + BATCH_SIZE);

      const items: BatchScheduledBotItem[] = batch.map((event) => ({
        meeting_url: event.conferenceUrl!,
        join_at: event.startsAt!,
        bot_name: 'Twenty CRM Recorder',
        transcription_enabled: true,
        transcription_config: { provider: 'gladia' as const },
        extra: {
          calendarEventId: event.id,
          workspaceMemberId: event.workspaceMemberId,
          meeting_url: event.conferenceUrl,
        },
        callback_enabled: true as const,
        callback_config: {
          url: callbackUrl,
          secret: apiKey,
        },
      }));

      try {
        const batchResult = await client.batchCreateScheduledBots(items);

        // Create placeholder recordings for successfully scheduled bots
        for (const { index, bot_id: botId } of batchResult.data) {
          const event = batch[index];
          try {
            await upsertRecording({
              botId,
              name: event.title ? `Scheduled: ${event.title}` : `Scheduled: ${event.conferenceUrl}`,
              date: event.startsAt!,
              duration: 0,
              platform: detectPlatform(event.conferenceUrl!),
              status: 'SCHEDULED',
              meetingUrl: { primaryLinkLabel: 'Join Meeting', primaryLinkUrl: event.conferenceUrl!, secondaryLinks: null },
              transcript: '',
              calendarEventId: event.id,
              workspaceMemberId: event.workspaceMemberId,
            });
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            logger.warn(`Failed to create placeholder for bot ${botId}: ${msg}`);
          }
          result.scheduled++;
        }

        for (const err of batchResult.errors) {
          const event = batch[err.index];
          result.errors.push(`Event ${event?.id}: ${err.code} - ${err.message}`);
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        result.errors.push(`Batch API error: ${msg}`);
        logger.error(`Batch API call failed: ${msg}`);
      }
    }

    logger.debug(`batch complete: ${result.scheduled} scheduled, ${result.errors.length} errors`);
    return result;
  },
});

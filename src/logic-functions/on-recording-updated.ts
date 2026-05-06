import {
  defineLogicFunction,
  type DatabaseEventPayload,
  type ObjectRecordCreateEvent,
  type ObjectRecordUpdateEvent,
} from 'twenty-sdk/define';
import { createLogger } from '../logger';
import { generateSummary } from '../generate-summary';
import { MeetingBaasApiClient } from '../meeting-baas-api-client';
import { upsertRecordingSummary } from '../twenty-sync-service';
import { downloadAndStoreRecording } from '../twenty-file-upload';

const logger = createLogger('on-recording-updated');

type Recording = {
  transcript?: string | null;
  summary?: string | null;
  botId?: string | null;
  status?: string | null;
};

type RecordingEvent = DatabaseEventPayload<
  ObjectRecordUpdateEvent<Recording> | ObjectRecordCreateEvent<Recording>
>;

/**
 * Fetch a fresh presigned video URL from Meeting BaaS using the bot ID.
 */
const fetchVideoUrl = async (botId: string): Promise<string | null> => {
  const apiKey = process.env.MEETING_BAAS_API_KEY;
  if (!apiKey) {
    logger.error('MEETING_BAAS_API_KEY not configured, cannot fetch video URL');
    return null;
  }

  const client = new MeetingBaasApiClient(apiKey);
  const bot = await client.getBotDetails(botId);
  return bot.video ?? null;
};

const handler = async (
  event: RecordingEvent,
): Promise<object | undefined> => {
  const { properties, recordId } = event;
  const after = properties.after;
  const before = 'before' in properties ? properties.before : undefined;

  // Generate summary when transcript is set/changed and no summary exists yet
  const transcriptChanged =
    !!after?.transcript && after.transcript !== before?.transcript;
  const needsSummary = transcriptChanged && !after?.summary;

  // Store video when recording transitions to COMPLETED with a botId
  const becameCompleted =
    after?.status === 'COMPLETED' && before?.status !== 'COMPLETED';
  const createdCompleted = !before && after?.status === 'COMPLETED';
  const storeLocally = process.env.STORE_RECORDINGS_LOCALLY !== 'false';
  const needsVideo =
    (becameCompleted || createdCompleted) && !!after?.botId && storeLocally;

  if (!needsSummary && !needsVideo) {
    return { skipped: true, reason: 'no actionable changes' };
  }

  logger.debug(
    `recordId=${recordId} needsSummary=${needsSummary} needsVideo=${needsVideo} botId=${after?.botId}`,
  );

  let summaryGenerated = false;
  let videoStored = false;

  // Generate AI summary
  if (needsSummary && after?.transcript) {
    try {
      const summary = await generateSummary(after.transcript);
      if (summary) {
        await upsertRecordingSummary(recordId, summary);
        summaryGenerated = true;
        logger.debug(`summary saved (${summary.length} chars)`);
      } else {
        logger.debug('summary: none (AI returned empty)');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`summary generation failed: ${msg}`);
    }
  }

  // Download and store MP4 using a fresh presigned URL from Meeting BaaS
  if (needsVideo && after?.botId) {
    try {
      const videoUrl = await fetchVideoUrl(after.botId);
      if (videoUrl) {
        videoStored = await downloadAndStoreRecording(videoUrl, recordId);
        if (videoStored) {
          logger.debug('video file stored');
        }
      } else {
        logger.debug('no video URL from Meeting BaaS');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`video storage failed: ${msg}`);
    }
  }

  return { recordId, summaryGenerated, videoStored };
};

export default defineLogicFunction({
  universalIdentifier: 'e760d0c6-f462-4798-ae12-0d863e573881',
  name: 'on-recording-updated',
  description:
    'Generates AI summary and stores video file when a recording is completed or gets a transcript.',
  timeoutSeconds: 300,
  handler,
  databaseEventTriggerSettings: {
    eventName: 'recording.*',
    updatedFields: ['transcript', 'status'],
  },
});

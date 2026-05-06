import { createLogger } from './logger';
import { CoreApiClient } from 'twenty-client-sdk/core';
import { getApiUrl } from './utils';
import { VIDEO_FILE_FIELD_ID } from './objects/recording';

const logger = createLogger('file-upload');

// File upload needs the app access token (which carries the app role with UPLOAD_FILE/
// DOWNLOAD_FILE flags). The global getApiToken() prefers TWENTY_API_KEY which may be a
// workspace API key without those permissions.
const getFileUploadToken = (): string =>
  process.env.TWENTY_APP_ACCESS_TOKEN ?? process.env.TWENTY_API_KEY ?? '';

const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB

const getCoreClient = (): CoreApiClient =>
  new CoreApiClient({
    url: `${getApiUrl()}/graphql`,
    headers: { Authorization: `Bearer ${getFileUploadToken()}` },
  });

/**
 * Link an uploaded file to a Recording's videoFile field via REST API.
 */
const linkFileToRecording = async (
  recordingId: string,
  fileId: string,
  label: string,
): Promise<void> => {
  const url = `${getApiUrl()}/rest/recordings/${recordingId}`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${getFileUploadToken()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      videoFile: [{ fileId, label }],
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Failed to link file to recording: ${response.status} ${text}`);
  }
};

/**
 * Download the MP4 from Meeting BaaS, upload it to Twenty's file storage,
 * and link it to the recording. Non-fatal — logs errors but doesn't throw.
 */
export const downloadAndStoreRecording = async (
  videoUrl: string,
  recordingId: string,
): Promise<boolean> => {
  if (!videoUrl) {
    logger.debug('no video URL provided, skipping file storage');
    return false;
  }

  try {
    // Download the MP4
    logger.debug(`downloading MP4 from ${videoUrl}`);
    const downloadResponse = await fetch(videoUrl);
    if (!downloadResponse.ok) {
      throw new Error(`Download failed: ${downloadResponse.status}`);
    }

    const contentLength = downloadResponse.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > MAX_FILE_SIZE) {
      logger.warn(`MP4 too large (${contentLength} bytes), skipping file storage`);
      return false;
    }

    const buffer = await downloadResponse.arrayBuffer();
    if (buffer.byteLength > MAX_FILE_SIZE) {
      logger.warn(`MP4 too large (${buffer.byteLength} bytes), skipping file storage`);
      return false;
    }

    logger.debug(`downloaded ${buffer.byteLength} bytes, uploading to Twenty`);

    // Upload to Twenty's file storage via CoreApiClient
    const client = getCoreClient();
    const fileName = `recording-${recordingId}.mp4`;
    const uploaded = await client.uploadFile(
      Buffer.from(buffer),
      fileName,
      'video/mp4',
      VIDEO_FILE_FIELD_ID,
    );

    logger.debug(`uploaded file id=${uploaded.id}, linking to recording`);

    // Link the file to the recording
    await linkFileToRecording(recordingId, uploaded.id, 'Meeting Recording');

    logger.debug(`recording ${recordingId} video file stored successfully`);
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error(`failed to store recording video: ${msg}`);
    // Non-fatal — the recording detail page can still fetch the video on demand
    return false;
  }
};

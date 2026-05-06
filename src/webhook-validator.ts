import { createHash } from 'crypto';
import type { V2 } from '@meeting-baas/sdk';

// Re-export SDK types for use throughout the codebase
export type ParsedWebhookPayload =
  | V2.BotWebhookCompleted
  | V2.BotWebhookFailed
  | V2.BotWebhookStatusChange;

export type SignatureVerificationResult = {
  isValid: boolean;
  reason?: string;
};

// V2 authenticates callbacks via x-mb-secret header (the secret from callback_config)
export const verifyWebhookApiKey = (
  headers: Record<string, string> | undefined,
  expectedKey: string
): SignatureVerificationResult => {
  if (!expectedKey) {
    return { isValid: false, reason: 'MEETING_BAAS_API_KEY not configured' };
  }

  if (!headers) {
    return { isValid: false, reason: 'no headers provided' };
  }

  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    normalized[k.toLowerCase()] = v;
  }

  const mbSecret = normalized['x-mb-secret'];
  if (mbSecret) {
    return mbSecret === expectedKey
      ? { isValid: true }
      : { isValid: false, reason: 'x-mb-secret mismatch' };
  }

  return { isValid: false, reason: 'missing x-mb-secret header' };
};

export const getApiKeyFingerprint = (apiKey: string): string => {
  return createHash('sha256').update(apiKey).digest('hex').substring(0, 8);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const hasBotId = (value: unknown): value is { bot_id: string } =>
  isRecord(value) && typeof value.bot_id === 'string' && value.bot_id.length > 0;

const hasStatusCode = (
  value: unknown,
): value is { bot_id: string; status: { code: string } } =>
  isRecord(value) &&
  typeof value.bot_id === 'string' &&
  value.bot_id.length > 0 &&
  isRecord(value.status) &&
  typeof value.status.code === 'string' &&
  value.status.code.length > 0;

const isCompletedWebhook = (value: unknown): value is V2.BotWebhookCompleted =>
  isRecord(value) && value.event === 'bot.completed' && hasBotId(value.data);

const isFailedWebhook = (value: unknown): value is V2.BotWebhookFailed =>
  isRecord(value) && value.event === 'bot.failed' && hasBotId(value.data);

const isStatusChangeWebhook = (value: unknown): value is V2.BotWebhookStatusChange =>
  isRecord(value) &&
  value.event === 'bot.status_change' &&
  hasStatusCode(value.data);

const parsePayloadCandidate = (value: unknown): ParsedWebhookPayload | null => {
  if (isCompletedWebhook(value)) return value;
  if (isFailedWebhook(value)) return value;
  if (isStatusChangeWebhook(value)) return value;
  return null;
};

// Extract webhook payload from various envelope formats. Handles:
// - Direct payload: { event, data }
// - Wrapped payload (Twenty logic function): { body: { event, data }, headers: {...} }
// - String JSON payloads
export const parseWebhookPayload = (
  params: unknown
): { payload: ParsedWebhookPayload; extractedHeaders?: Record<string, string> } => {
  let normalizedParams = params;
  let extractedHeaders: Record<string, string> | undefined;

  if (typeof normalizedParams === 'string') {
    try {
      normalizedParams = JSON.parse(normalizedParams);
    } catch {
      throw new Error('Invalid or missing webhook payload');
    }
  }

  // Try direct parse first
  const directPayload = parsePayloadCandidate(normalizedParams);
  if (directPayload) {
    return { payload: directPayload };
  }

  // Try unwrapping from a wrapper object (Twenty logic function envelope)
  if (isRecord(normalizedParams)) {
    const wrapper = normalizedParams;

    if (isRecord(wrapper.headers)) {
      extractedHeaders = Object.fromEntries(
        Object.entries(wrapper.headers).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
    }

    for (const key of ['body', 'params', 'payload', 'data']) {
      const candidate = wrapper[key];
      const parsedCandidate = parsePayloadCandidate(candidate);
      if (parsedCandidate) {
        return { payload: parsedCandidate, extractedHeaders };
      }
    }

    // Try reconstructing from top-level event + data fields
    if (typeof wrapper['event'] === 'string' && wrapper['data']) {
      const reconstructed = { event: wrapper['event'], data: wrapper['data'], extra: wrapper['extra'] };
      const parsedReconstructed = parsePayloadCandidate(reconstructed);
      if (parsedReconstructed) {
        return { payload: parsedReconstructed, extractedHeaders };
      }
    }
  }

  throw new Error('Invalid or missing webhook payload');
};

import { defineLogicFunction } from 'twenty-sdk/define';
import {
  extractActionsFromAnswer,
  generateAiTextServerSide,
  parseJsonBody,
  requireNonEmptyString,
  requireRecordingFromBody,
} from './recording-detail-service';

type RequestBody = {
  recordingId?: string;
  question?: string;
};

const CHAT_SYSTEM_PROMPT = [
  'You are analyzing a meeting recording. Answer questions about the content.',
  'When suggesting action items, prefix each with "ACTION:" on its own line.',
  'Use markdown for formatting.',
].join('\n');

export default defineLogicFunction({
  universalIdentifier: '37a6eb35-7ab2-4381-96d8-a86a50726941',
  name: 'recording-chat',
  description: 'Answers questions about a recording transcript.',
  timeoutSeconds: 60,
  httpRouteTriggerSettings: {
    path: '/recording-chat',
    httpMethod: 'POST',
    isAuthRequired: true,
    forwardedRequestHeaders: [],
  },
  handler: async (event: { body?: RequestBody | string | null }) => {
    const body = parseJsonBody<RequestBody>(event?.body);
    const resolved = await requireRecordingFromBody(body);
    if ('statusCode' in resolved) {
      return resolved;
    }

    const question = requireNonEmptyString(body?.question, 'question');
    if (typeof question !== 'string') {
      return question;
    }

    const { recording } = resolved;
    const context = recording.transcript.trim()
      ? `Meeting transcript:\n${recording.transcript}\n\nUser question: ${question}`
      : question;
    const answer = await generateAiTextServerSide(CHAT_SYSTEM_PROMPT, context);

    return {
      statusCode: 200,
      answer: answer ?? 'Sorry, I could not generate a response.',
      actions: answer ? extractActionsFromAnswer(answer) : [],
    };
  },
});

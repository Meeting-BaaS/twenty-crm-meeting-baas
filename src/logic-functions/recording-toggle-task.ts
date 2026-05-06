import { defineLogicFunction } from 'twenty-sdk/define';
import {
  ensureTaskBelongsToRecording,
  parseJsonBody,
  requireNonEmptyString,
  requireRecordingFromBody,
  updateTaskStatus,
} from './recording-detail-service';

type RequestBody = {
  recordingId?: string;
  taskId?: string;
  done?: boolean;
};

export default defineLogicFunction({
  universalIdentifier: '5a33077c-5f44-4ce6-958a-df5a4431304a',
  name: 'recording-toggle-task',
  description: 'Toggles a linked task status for a recording.',
  timeoutSeconds: 30,
  httpRouteTriggerSettings: {
    path: '/recording-toggle-task',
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

    const taskId = requireNonEmptyString(body?.taskId, 'taskId');
    const done = body?.done === true;
    if (typeof taskId !== 'string') {
      return taskId;
    }

    const belongs = await ensureTaskBelongsToRecording(taskId, resolved.recordingId);
    if (!belongs) {
      return { statusCode: 403, error: 'Task does not belong to this recording' };
    }

    await updateTaskStatus(taskId, done);

    return {
      statusCode: 200,
      success: true,
    };
  },
});

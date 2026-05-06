import { defineLogicFunction } from 'twenty-sdk/define';
import {
  createTaskForRecording,
  parseJsonBody,
  requireNonEmptyString,
  requireRecordingFromBody,
} from './recording-detail-service';

type RequestBody = {
  recordingId?: string;
  title?: string;
};

export default defineLogicFunction({
  universalIdentifier: '9876d90c-a42f-4cf5-a33f-6824fd0c40a8',
  name: 'recording-create-task',
  description: 'Creates a task linked to a recording.',
  timeoutSeconds: 30,
  httpRouteTriggerSettings: {
    path: '/recording-create-task',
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

    const title = requireNonEmptyString(body?.title, 'title');
    if (typeof title !== 'string') {
      return title;
    }

    const task = await createTaskForRecording(title, resolved.recordingId);
    if (!task) {
      return { statusCode: 500, error: 'Failed to create task' };
    }

    return {
      statusCode: 200,
      task,
    };
  },
});

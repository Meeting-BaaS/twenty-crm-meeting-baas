import axios from 'axios';
import { getApiToken, getApiUrl, getRestApiUrl, restHeaders } from '../utils';
import { connectionNodes, getCoreClient } from '../twenty-core-client';
import { createLogger } from '../logger';

export type RecordingDetail = {
  id: string;
  name: string;
  botId: string;
  transcript: string;
  summary: string;
  videoFile?: Array<{ url?: string; extension?: string }>;
  participantNames?: string;
  duration?: number;
  status?: string;
};

export type LinkedTask = {
  id: string;
  title: string;
  status: string;
};

export type ErrorResponse = {
  statusCode: number;
  error: string;
};

type RecordingBody = {
  recordingId?: string;
};

export type RecordingRequestResult = {
  recordingId: string;
  recording: RecordingDetail;
};

type RecordingRestRow = {
  videoFile?: Array<{ url?: string; extension?: string }>;
};

type RecordingQueryRow = {
  id?: string;
  name?: string | null;
  botId?: string | null;
  transcript?: string | null;
  summary?: string | null;
  participantNames?: string | null;
  duration?: number | null;
  status?: string | null;
};

type EmbeddedTaskRow = {
  id?: string;
  title?: string | null;
  status?: string | null;
};

type TaskTargetRow = {
  id?: string;
  taskId?: string;
  recordingId?: string;
  task?: EmbeddedTaskRow | null;
};

type RecordingRestEnvelope = {
  data?: {
    recording?: RecordingRestRow;
  } | RecordingRestRow;
};

type QueryEdge<TNode> = {
  node?: TNode | null;
};

type TaskTargetsQueryResult = {
  taskTargets?: {
    edges?: QueryEdge<TaskTargetRow>[] | null;
  };
};

const extractRecordingRestRow = (value: unknown): RecordingRestRow | null => {
  if (!value || typeof value !== 'object') return null;
  if ('videoFile' in value) return value as RecordingRestRow;
  if ('recording' in value && value.recording && typeof value.recording === 'object') {
    return value.recording as RecordingRestRow;
  }
  if ('data' in value) return extractRecordingRestRow(value.data);
  return null;
};

const AI_MAX_PROMPT_CHARS = 20000;
const logger = createLogger('recording-detail');

const trimPrompt = (text: string): string => text.trim().slice(0, AI_MAX_PROMPT_CHARS);

export const parseJsonBody = <T>(body: unknown): T | null => {
  if (!body) return null;
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as T;
    } catch {
      return null;
    }
  }
  return body as T;
};

export const requireNonEmptyString = (
  value: string | null | undefined,
  fieldName: string,
): string | ErrorResponse => {
  const normalized = value?.trim();
  if (!normalized) {
    return { statusCode: 400, error: `${fieldName} is required` };
  }
  return normalized;
};

export const requireRecordingFromBody = async <TBody extends RecordingBody>(
  body: TBody | null,
): Promise<RecordingRequestResult | ErrorResponse> => {
  const recordingId = requireNonEmptyString(body?.recordingId, 'recordingId');
  if (typeof recordingId !== 'string') {
    return recordingId;
  }

  const recording = await fetchRecordingDetail(recordingId);
  if (!recording) {
    return { statusCode: 404, error: 'Recording not found' };
  }

  return { recordingId, recording };
};

export const fetchRecordingDetail = async (
  recordingId: string,
): Promise<RecordingDetail | null> => {
  const client = getCoreClient();
  const queryResult = await client.query({
    recording: {
      __args: {
        filter: {
          id: { eq: recordingId },
        },
      },
      id: true,
      name: true,
      botId: true,
      transcript: true,
      summary: true,
      participantNames: true,
      duration: true,
      status: true,
    },
  });
  const recording = (queryResult as { recording?: RecordingQueryRow | null }).recording;

  if (!recording?.id) return null;

  let videoFile: Array<{ url?: string; extension?: string }> = [];
  try {
    const response = await axios.get<RecordingRestEnvelope>(
      `${getRestApiUrl()}/recordings/${recordingId}`,
      {
      headers: restHeaders(),
      },
    );
    const rec = extractRecordingRestRow(response.data);
    videoFile = rec?.videoFile ?? [];
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.warn(`videoFile fetch failed for recording ${recordingId}: ${msg}`);
  }

  return {
    id: recording.id,
    name: recording.name ?? '',
    botId: recording.botId ?? '',
    transcript: recording.transcript ?? '',
    summary: recording.summary ?? '',
    videoFile,
    participantNames: recording.participantNames ?? '',
    duration: recording.duration ?? 0,
    status: recording.status ?? '',
  };
};

export const fetchLinkedTasksForRecording = async (
  recordingId: string,
): Promise<LinkedTask[]> => {
  try {
    const client = getCoreClient();
    const queryResult = await client.query({
      taskTargets: {
        __args: {
          first: 50,
          filter: {
            targetRecordingId: { eq: recordingId },
          } as never,
        },
        edges: {
          node: {
            taskId: true,
            task: {
              id: true,
              title: true,
              status: true,
            },
          },
        },
      },
    });
    const taskTargets = (queryResult as TaskTargetsQueryResult).taskTargets;
    const targets = connectionNodes(taskTargets?.edges as QueryEdge<TaskTargetRow>[] | null | undefined) as TaskTargetRow[];

    const embedded = targets.flatMap((target) =>
      target.task?.id && target.task.title && target.task.status
        ? [{ id: target.task.id, title: target.task.title, status: target.task.status }]
        : [],
    );
    if (embedded.length > 0) return embedded;

    return [];
  } catch {
    return [];
  }
};

export const createTaskForRecording = async (
  title: string,
  recordingId: string,
): Promise<LinkedTask | null> => {
  const normalizedTitle = title.trim();
  if (!normalizedTitle) return null;

  const client = getCoreClient();
  const { createTask } = await client.mutation({
    createTask: {
      __args: {
        data: {
          title: normalizedTitle,
          status: 'TODO',
        },
      },
      id: true,
      title: true,
      status: true,
    },
  });
  const taskId = createTask?.id;

  if (!taskId) {
    return null;
  }

  await client.mutation({
    createTaskTarget: {
      __args: {
        data: {
          taskId,
          targetRecordingId: recordingId,
        },
      },
      id: true,
    },
  });

  return {
    id: taskId,
    title: createTask.title ?? normalizedTitle,
    status: createTask.status ?? 'TODO',
  };
};

export const ensureTaskBelongsToRecording = async (
  taskId: string,
  recordingId: string,
): Promise<boolean> => {
  const client = getCoreClient();
  const queryResult = await client.query({
    taskTargets: {
      __args: {
        first: 1,
        filter: {
          taskId: { eq: taskId },
          targetRecordingId: { eq: recordingId },
        } as never,
      },
      edges: {
        node: {
          id: true,
        },
      },
    },
  });
  const taskTargets = (queryResult as TaskTargetsQueryResult).taskTargets;
  return connectionNodes(taskTargets?.edges as QueryEdge<TaskTargetRow>[] | null | undefined).length > 0;
};

export const updateTaskStatus = async (
  taskId: string,
  done: boolean,
): Promise<void> => {
  const client = getCoreClient();
  await client.mutation({
    updateTask: {
      __args: {
        id: taskId,
        data: {
          status: done ? 'DONE' : 'TODO',
        },
      },
      id: true,
    },
  });
};

export const generateAiTextServerSide = async (
  systemPrompt: string,
  userPrompt: string,
): Promise<string | null> => {
  const token = getApiToken();
  const normalizedPrompt = trimPrompt(userPrompt);

  if (!token || !normalizedPrompt) return null;

  const response = await axios.post(
    `${getApiUrl()}/rest/ai/generate-text`,
    {
      systemPrompt,
      userPrompt: normalizedPrompt,
    },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    },
  );

  const text = response.data?.text;
  return typeof text === 'string' && text.trim().length > 0 ? text.trim() : null;
};

export const extractActionsFromAnswer = (content: string): string[] =>
  content
    .split('\n')
    .filter((line) => line.trim().startsWith('ACTION:'))
    .map((line) => line.replace(/^ACTION:\s*/, '').trim())
    .filter(Boolean);

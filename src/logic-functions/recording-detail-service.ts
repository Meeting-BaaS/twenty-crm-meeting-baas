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
  mp4Url: { primaryLinkUrl?: string } | null;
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

type TaskTargetRow = {
  taskId?: string;
  recordingId?: string;
  task?: LinkedTask;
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

export const fetchRecordingDetail = async (
  recordingId: string,
): Promise<RecordingDetail | null> => {
  const client = getCoreClient();
  const { recording } = await client.query({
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
      mp4Url: {
        primaryLinkUrl: true,
      },
      participantNames: true,
      duration: true,
      status: true,
    },
  });

  if (!recording?.id) return null;

  let videoFile: Array<{ url?: string; extension?: string }> = [];
  try {
    const response = await axios.get(`${getRestApiUrl()}/recordings/${recordingId}`, {
      headers: restHeaders(),
    });
    const body = response.data?.data ?? response.data;
    const rec = body?.recording ?? body;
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
    mp4Url: recording.mp4Url ?? null,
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
    const { taskTargets } = await client.query({
      taskTargets: {
        __args: {
          first: 50,
          filter: {
            recordingId: { eq: recordingId },
          },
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
    const targets = connectionNodes(taskTargets?.edges);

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
          recordingId,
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
  const { taskTargets } = await client.query({
    taskTargets: {
      __args: {
        first: 1,
        filter: {
          taskId: { eq: taskId },
          recordingId: { eq: recordingId },
        },
      },
      edges: {
        node: {
          id: true,
        },
      },
    },
  });
  return connectionNodes(taskTargets?.edges).length > 0;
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

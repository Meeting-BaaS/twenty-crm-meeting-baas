// Shared API helpers, types, and styled components for recording front components.

import styled from '@emotion/styled';

// -- API helpers ----------------------------------------------------------

const getApiUrl = () => process.env.TWENTY_API_URL ?? '';
const getToken = () => process.env.TWENTY_APP_ACCESS_TOKEN ?? '';

export const postAppRoute = async <TResponse,>(
  path: string,
  body: Record<string, unknown>,
): Promise<TResponse> => {
  const response = await fetch(`${getApiUrl()}/s/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${getToken()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as {
    statusCode?: number;
    error?: string;
  } & TResponse;

  if (!response.ok || (typeof json.statusCode === 'number' && json.statusCode >= 400)) {
    throw new Error(json.error || `Request failed: ${response.status}`);
  }

  return json;
};

// -- Types ----------------------------------------------------------------

export type Recording = {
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

export type TranscriptEntry = { speaker: string; text: string };
export type LinkedTask = { id: string; title: string; status: string };
export type ChatMessage = { role: 'user' | 'assistant'; content: string };
export type GeneratedItem = {
  title: string;
  assignee: string | null;
  saved?: boolean;
  taskId?: string;
};

export type RecordingDetailDataResponse = {
  recording: Recording;
  linkedTasks: LinkedTask[];
};

export type CreateTaskResponse = {
  task: LinkedTask;
};

export type GenerateActionItemsResponse = {
  items: Array<{ title: string; assignee: string | null }>;
};

export type RecordingChatResponse = {
  answer: string;
  actions: string[];
};

// -- Helpers --------------------------------------------------------------

export const parseTranscript = (raw: string): TranscriptEntry[] => {
  if (!raw) return [];
  return raw
    .split('\n')
    .filter((l) => l.trim())
    .map((line) => {
      const idx = line.indexOf(':');
      if (idx > 0 && idx < 50) {
        return { speaker: line.slice(0, idx).trim(), text: line.slice(idx + 1).trim() };
      }
      return { speaker: '', text: line.trim() };
    });
};

export const createTask = async (
  title: string,
  recordingId: string,
): Promise<LinkedTask | null> => {
  const json = await postAppRoute<CreateTaskResponse>('recording-create-task', {
    title,
    recordingId,
  });
  return json.task ?? null;
};

export const toggleTaskStatus = async (
  taskId: string,
  recordingId: string,
  done: boolean,
): Promise<void> => {
  await postAppRoute('recording-toggle-task', {
    taskId,
    recordingId,
    done,
  });
};

export const fetchVideoUrl = async (botId: string): Promise<string | null> => {
  try {
    const data = await postAppRoute<{ videoUrl?: string }>('recording-video', { botId });
    return data.videoUrl ?? null;
  } catch {
    return null;
  }
};

// -- Shared styled components ---------------------------------------------

export const StyledWidgetRoot = styled.div`
  font-family: 'Inter', sans-serif;
  min-height: 80px;
`;

export const StyledLoading = styled.div`
  color: var(--t-font-color-secondary);
  font-family: 'Inter', sans-serif;
  font-size: 14px;
  min-height: 80px;
  padding: 40px 20px;
  text-align: center;
`;

export const StyledEmpty = styled.div`
  color: var(--t-font-color-tertiary);
  font-size: 13px;
  min-height: 60px;
  padding: 20px;
  text-align: center;
`;

export const StyledMarkdownContent = styled.div`
  color: var(--t-font-color-primary);
  font-size: 13.5px;
  line-height: 1.7;

  &::-webkit-scrollbar {
    width: 6px;
  }
  &::-webkit-scrollbar-thumb {
    background: rgba(0, 0, 0, 0.12);
    border-radius: 3px;
  }

  h1, h2, h3, h4, h5, h6 {
    margin-top: 1.2em;
    margin-bottom: 0.5em;
    font-weight: 600;
    &:first-child { margin-top: 0; }
  }
  p { margin: 0.6em 0; }
  ul, ol { padding-left: 1.5em; margin: 0.5em 0; }
  code {
    background: rgba(0, 0, 0, 0.04);
    border-radius: 4px;
    font-size: 0.88em;
    padding: 2px 6px;
  }
  blockquote {
    border-left: 3px solid var(--t-border-color-medium);
    color: var(--t-font-color-secondary);
    margin: 0.6em 0;
    padding-left: 1em;
  }
`;

export const StyledButton = styled.button<{ variant?: 'primary' | 'secondary' }>`
  align-items: center;
  background: ${({ variant }) =>
    variant === 'secondary' ? 'var(--t-background-primary)' : 'var(--t-accent-primary)'};
  border: 1px solid ${({ variant }) =>
    variant === 'secondary' ? 'var(--t-border-color-medium)' : 'var(--t-accent-primary)'};
  border-radius: var(--t-border-radius-md);
  color: ${({ variant }) =>
    variant === 'secondary' ? 'var(--t-font-color-primary)' : 'var(--t-font-color-inverted)'};
  cursor: pointer;
  display: inline-flex;
  font-family: 'Inter', sans-serif;
  font-size: 13px;
  font-weight: 500;
  height: 32px;
  justify-content: center;
  padding: 0 14px;
  transition: opacity 0.15s ease;
  white-space: nowrap;

  &:hover:not(:disabled) { opacity: 0.85; }
  &:disabled { cursor: not-allowed; opacity: 0.5; }
`;

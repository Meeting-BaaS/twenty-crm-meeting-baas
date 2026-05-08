import styled from '@emotion/styled';
import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { defineFrontComponent } from 'twenty-sdk/define';
import { useRecordId } from 'twenty-sdk/front-component';
import {
  postAppRoute,
  createTask,
  toggleTaskStatus,
  StyledLoading,
  StyledEmpty,
  StyledMarkdownContent,
  StyledButton,
  StyledWidgetRoot,
  type LinkedTask,
  type GeneratedItem,
  type ChatMessage,
  type RecordingDetailDataResponse,
  type GenerateActionItemsResponse,
  type RecordingChatResponse,
} from './recording-shared';

export const RECORDING_ACTIONS_FRONT_COMPONENT_ID =
  '9b283b6f-5df1-44c9-8333-adedc0d93729';

// -- Styled components ----------------------------------------------------

const StyledWrapper = styled.div`
  display: flex;
  flex-direction: column;
  gap: 20px;
  font-family: 'Inter', sans-serif;
  min-height: 120px;
`;

const StyledSection = styled.div`
  background: var(--t-background-primary);
  border: 1px solid var(--t-border-color-medium);
  border-radius: var(--t-border-radius-md);
  overflow: hidden;
`;

const StyledSectionHeader = styled.div`
  border-bottom: 1px solid var(--t-border-color-medium);
  color: var(--t-font-color-primary);
  font-size: 14px;
  font-weight: 600;
  padding: 12px 16px;
`;

const StyledSectionBody = styled.div`
  padding: 16px;
`;

const StyledTaskRow = styled.label`
  align-items: center;
  cursor: pointer;
  display: flex;
  gap: 10px;
  padding: 6px 0;

  & + & {
    border-top: 1px solid var(--t-border-color-light, rgba(0, 0, 0, 0.06));
  }
`;

const StyledCheckbox = styled.input`
  accent-color: var(--t-accent-primary);
  cursor: pointer;
  height: 16px;
  width: 16px;
`;

const StyledTaskTitle = styled.span<{ done: boolean }>`
  color: var(--t-font-color-primary);
  font-size: 13px;
  text-decoration: ${({ done }) => (done ? 'line-through' : 'none')};
  opacity: ${({ done }) => (done ? 0.6 : 1)};
`;

const StyledGeneratedItem = styled.div`
  align-items: center;
  display: flex;
  gap: 10px;
  justify-content: space-between;
  padding: 6px 0;

  & + & {
    border-top: 1px solid var(--t-border-color-light, rgba(0, 0, 0, 0.06));
  }
`;

const StyledGeneratedTitle = styled.span`
  color: var(--t-font-color-primary);
  flex: 1;
  font-size: 13px;
  min-width: 0;
`;

const StyledChatMessages = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 300px;
  overflow-y: auto;
  padding-bottom: 4px;

  &::-webkit-scrollbar {
    width: 6px;
  }
  &::-webkit-scrollbar-thumb {
    background: rgba(0, 0, 0, 0.12);
    border-radius: 3px;
  }
`;

const StyledChatBubble = styled.div<{ role: 'user' | 'assistant' }>`
  align-self: ${({ role }) => (role === 'user' ? 'flex-end' : 'flex-start')};
  background: ${({ role }) =>
    role === 'user' ? 'var(--t-accent-primary)' : 'var(--t-background-secondary, #f5f5f5)'};
  border-radius: 12px;
  color: ${({ role }) =>
    role === 'user' ? 'var(--t-font-color-inverted)' : 'var(--t-font-color-primary)'};
  font-size: 13px;
  line-height: 1.5;
  max-width: 85%;
  padding: 8px 14px;
`;

const StyledChatInputRow = styled.div`
  display: flex;
  gap: 8px;
  margin-top: 8px;
`;

const StyledInput = styled.input`
  background: var(--t-background-primary);
  border: 1px solid var(--t-border-color-medium);
  border-radius: var(--t-border-radius-md);
  color: var(--t-font-color-primary);
  flex: 1;
  font-family: 'Inter', sans-serif;
  font-size: 13px;
  height: 32px;
  outline: none;
  padding: 0 12px;

  &:focus {
    border-color: var(--t-accent-primary);
  }
`;

// -- Component ------------------------------------------------------------

const RecordingActions = () => {
  const recordId = useRecordId();
  const [loading, setLoading] = useState(true);
  const [hasTranscript, setHasTranscript] = useState(false);
  const [linkedTasks, setLinkedTasks] = useState<LinkedTask[]>([]);
  const [generatedItems, setGeneratedItems] = useState<GeneratedItem[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!recordId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await postAppRoute<RecordingDetailDataResponse>('recording-detail-data', {
          recordingId: recordId,
        });
        if (!cancelled) {
          setLinkedTasks(data.linkedTasks);
          setHasTranscript(!!data.recording.transcript?.trim());
        }
      } catch {
        // data unavailable
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [recordId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  if (!recordId) return <StyledWidgetRoot><StyledEmpty>No recording selected</StyledEmpty></StyledWidgetRoot>;
  if (loading) return <StyledWidgetRoot><StyledLoading>Loading...</StyledLoading></StyledWidgetRoot>;

  const handleToggleTask = async (task: LinkedTask) => {
    const newDone = task.status !== 'DONE';
    setLinkedTasks((prev) =>
      prev.map((t) =>
        t.id === task.id ? { ...t, status: newDone ? 'DONE' : 'TODO' } : t,
      ),
    );
    await toggleTaskStatus(task.id, recordId, newDone);
  };

  const handleGenerateActionItems = async () => {
    if (isGenerating || !hasTranscript) return;
    setIsGenerating(true);
    try {
      const data = await postAppRoute<GenerateActionItemsResponse>('recording-generate-action-items', {
        recordingId: recordId,
      });
      setGeneratedItems(
        data.items.map((item) => ({
          title: item.title,
          assignee: item.assignee ?? null,
        })),
      );
    } catch {
      setGeneratedItems([]);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveItem = async (index: number) => {
    const item = generatedItems[index];
    if (!item || item.saved) return;
    const result = await createTask(item.title, recordId);
    if (result) {
      setGeneratedItems((prev) =>
        prev.map((g, i) =>
          i === index ? { ...g, saved: true, taskId: result.id } : g,
        ),
      );
      setLinkedTasks((prev) => [...prev, result]);
    }
  };

  const handleSendChat = async () => {
    const question = chatInput.trim();
    if (!question || isChatting) return;
    setChatInput('');
    setChatMessages((prev) => [...prev, { role: 'user', content: question }]);
    setIsChatting(true);
    try {
      const data = await postAppRoute<RecordingChatResponse>('recording-chat', {
        recordingId: recordId,
        question,
      });
      const actionLines = data.actions.map((action) => `ACTION: ${action}`);
      const reply = [data.answer, ...actionLines].filter(Boolean).join('\n');
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: reply || 'Sorry, I could not generate a response.' },
      ]);
    } catch {
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: 'An error occurred. Please try again.' },
      ]);
    } finally {
      setIsChatting(false);
    }
  };

  const handleCreateTaskFromChat = async (text: string) => {
    const result = await createTask(text, recordId);
    if (result) {
      setLinkedTasks((prev) => [...prev, result]);
    }
  };

  const handleChatKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendChat();
    }
  };

  const extractActions = (content: string): string[] =>
    content
      .split('\n')
      .filter((l) => l.trim().startsWith('ACTION:'))
      .map((l) => l.replace(/^ACTION:\s*/, '').trim());

  return (
    <StyledWrapper>
      {/* Action Items */}
      <StyledSection>
        <StyledSectionHeader>Action Items</StyledSectionHeader>
        <StyledSectionBody>
          {linkedTasks.length > 0 &&
            linkedTasks.map((task) => (
              <StyledTaskRow key={task.id}>
                <StyledCheckbox
                  type="checkbox"
                  checked={task.status === 'DONE'}
                  onChange={() => handleToggleTask(task)}
                />
                <StyledTaskTitle done={task.status === 'DONE'}>
                  {task.title}
                </StyledTaskTitle>
              </StyledTaskRow>
            ))}

          {generatedItems.length > 0 &&
            generatedItems.map((item, i) => (
              <StyledGeneratedItem key={i}>
                <StyledGeneratedTitle>
                  {item.title}
                  {item.assignee && (
                    <span style={{ color: 'var(--t-font-color-tertiary)', marginLeft: 6 }}>
                      ({item.assignee})
                    </span>
                  )}
                </StyledGeneratedTitle>
                <StyledButton
                  variant="secondary"
                  disabled={item.saved}
                  onClick={() => handleSaveItem(i)}
                >
                  {item.saved ? 'Saved' : 'Save'}
                </StyledButton>
              </StyledGeneratedItem>
            ))}

          {linkedTasks.length === 0 && generatedItems.length === 0 && (
            <StyledEmpty>No action items yet</StyledEmpty>
          )}

          <div style={{ marginTop: 12 }}>
            <StyledButton
              onClick={handleGenerateActionItems}
              disabled={isGenerating || !hasTranscript}
            >
              {isGenerating ? 'Generating...' : 'Generate Action Items'}
            </StyledButton>
          </div>
        </StyledSectionBody>
      </StyledSection>

      {/* AI Chat */}
      <StyledSection>
        <StyledSectionHeader>AI Chat</StyledSectionHeader>
        <StyledSectionBody>
          {chatMessages.length > 0 && (
            <StyledChatMessages>
              {chatMessages.map((msg, i) => (
                <div key={i}>
                  <StyledChatBubble role={msg.role}>
                    {msg.role === 'assistant' ? (
                      <StyledMarkdownContent>
                        <Markdown>{msg.content}</Markdown>
                      </StyledMarkdownContent>
                    ) : (
                      msg.content
                    )}
                  </StyledChatBubble>
                  {msg.role === 'assistant' &&
                    extractActions(msg.content).map((action, ai) => (
                      <div key={ai} style={{ marginTop: 4, marginLeft: 8 }}>
                        <StyledButton
                          variant="secondary"
                          onClick={() => handleCreateTaskFromChat(action)}
                        >
                          Create Task: {action.slice(0, 40)}
                          {action.length > 40 ? '...' : ''}
                        </StyledButton>
                      </div>
                    ))}
                </div>
              ))}
              <div ref={chatEndRef} />
            </StyledChatMessages>
          )}

          {chatMessages.length === 0 && (
            <StyledEmpty>Ask questions about this meeting</StyledEmpty>
          )}

          <StyledChatInputRow>
            <StyledInput
              placeholder="Ask about this meeting..."
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={handleChatKeyDown}
              disabled={isChatting}
            />
            <StyledButton onClick={handleSendChat} disabled={isChatting || !chatInput.trim()}>
              {isChatting ? '...' : 'Send'}
            </StyledButton>
          </StyledChatInputRow>
        </StyledSectionBody>
      </StyledSection>
    </StyledWrapper>
  );
};

export default defineFrontComponent({
  universalIdentifier: RECORDING_ACTIONS_FRONT_COMPONENT_ID,
  name: 'recording-actions',
  description: 'Action items and AI chat for a recording',
  component: RecordingActions,
});

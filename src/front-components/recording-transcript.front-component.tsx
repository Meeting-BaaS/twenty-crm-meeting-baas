import styled from '@emotion/styled';
import { useEffect, useState } from 'react';
import { defineFrontComponent } from 'twenty-sdk/define';
import { useRecordId } from 'twenty-sdk/front-component';
import {
  postAppRoute,
  parseTranscript,
  StyledLoading,
  StyledEmpty,
  StyledWidgetRoot,
  type RecordingDetailDataResponse,
  type TranscriptEntry,
} from './recording-shared';

export const RECORDING_TRANSCRIPT_FRONT_COMPONENT_ID =
  '8d5a38d9-3818-45e4-aa8e-713c9bf5949a';

const StyledTranscriptList = styled.div`
  max-height: 500px;
  overflow-y: auto;

  &::-webkit-scrollbar {
    width: 6px;
  }
  &::-webkit-scrollbar-track {
    background: transparent;
  }
  &::-webkit-scrollbar-thumb {
    background: rgba(0, 0, 0, 0.12);
    border-radius: 3px;
  }
`;

const StyledTranscriptEntry = styled.div`
  padding: 6px 0;

  & + & {
    border-top: 1px solid var(--t-border-color-light, rgba(0, 0, 0, 0.06));
  }
`;

const StyledSpeaker = styled.span`
  color: var(--t-accent-primary);
  font-size: 13px;
  font-weight: 600;
  margin-right: 8px;
`;

const StyledTranscriptText = styled.span`
  color: var(--t-font-color-primary);
  font-size: 13px;
  line-height: 1.5;
`;

const RecordingTranscript = () => {
  const recordId = useRecordId();
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [loading, setLoading] = useState(true);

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
          setEntries(parseTranscript(data.recording.transcript));
        }
      } catch {
        // transcript unavailable
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [recordId]);

  if (loading) return <StyledWidgetRoot><StyledLoading>Loading transcript...</StyledLoading></StyledWidgetRoot>;
  if (entries.length === 0) return <StyledWidgetRoot><StyledEmpty>No transcript available</StyledEmpty></StyledWidgetRoot>;

  return (
    <StyledWidgetRoot>
      <StyledTranscriptList>
        {entries.map((entry, i) => (
          <StyledTranscriptEntry key={i}>
            {entry.speaker && <StyledSpeaker>{entry.speaker}:</StyledSpeaker>}
            <StyledTranscriptText>{entry.text}</StyledTranscriptText>
          </StyledTranscriptEntry>
        ))}
      </StyledTranscriptList>
    </StyledWidgetRoot>
  );
};

export default defineFrontComponent({
  universalIdentifier: RECORDING_TRANSCRIPT_FRONT_COMPONENT_ID,
  name: 'recording-transcript',
  description: 'Transcript viewer for a recording',
  component: RecordingTranscript,
});

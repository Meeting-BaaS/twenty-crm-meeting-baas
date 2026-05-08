import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import { defineFrontComponent } from 'twenty-sdk/define';
import { useRecordId } from 'twenty-sdk/front-component';
import {
  postAppRoute,
  StyledLoading,
  StyledEmpty,
  StyledMarkdownContent,
  StyledWidgetRoot,
  type RecordingDetailDataResponse,
} from './recording-shared';

export const RECORDING_SUMMARY_FRONT_COMPONENT_ID =
  'd093b0e2-5daf-498b-a9ac-4af975868c9a';

const RecordingSummary = () => {
  const recordId = useRecordId();
  const [summary, setSummary] = useState<string>('');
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
          setSummary(data.recording.summary ?? '');
        }
      } catch {
        // summary unavailable
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [recordId]);

  if (loading) return <StyledWidgetRoot><StyledLoading>Loading summary...</StyledLoading></StyledWidgetRoot>;
  if (!summary) return <StyledWidgetRoot><StyledEmpty>No summary available</StyledEmpty></StyledWidgetRoot>;

  return (
    <StyledWidgetRoot>
      <StyledMarkdownContent>
        <Markdown>{summary}</Markdown>
      </StyledMarkdownContent>
    </StyledWidgetRoot>
  );
};

export default defineFrontComponent({
  universalIdentifier: RECORDING_SUMMARY_FRONT_COMPONENT_ID,
  name: 'recording-summary',
  description: 'AI summary for a recording',
  component: RecordingSummary,
});

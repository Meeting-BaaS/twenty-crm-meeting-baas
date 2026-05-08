import Markdown from 'react-markdown';
import { defineFrontComponent } from 'twenty-sdk/define';
import { useRecordId } from 'twenty-sdk/front-component';
import {
  StyledLoading,
  StyledEmpty,
  StyledMarkdownContent,
  StyledWidgetRoot,
  useRecordingDetailData,
} from './recording-shared';

export const RECORDING_SUMMARY_FRONT_COMPONENT_ID =
  'd093b0e2-5daf-498b-a9ac-4af975868c9a';

const RecordingSummary = () => {
  const recordId = useRecordId();
  const { data, loading } = useRecordingDetailData(recordId ?? undefined);
  const summary = data?.recording.summary ?? '';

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

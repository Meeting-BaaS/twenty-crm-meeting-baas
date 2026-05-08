import styled from '@emotion/styled';
import { useEffect, useState } from 'react';
import { defineFrontComponent } from 'twenty-sdk/define';
import { useRecordId } from 'twenty-sdk/front-component';
import {
  fetchVideoUrl,
  StyledLoading,
  StyledEmpty,
  StyledWidgetRoot,
  useRecordingDetailData,
} from './recording-shared';

export const RECORDING_VIDEO_FRONT_COMPONENT_ID =
  '9bfa4f00-ce82-480e-8f17-aaf020edc5d7';

const StyledVideoWrapper = styled.div`
  background: #000;
  border-radius: 8px;
  overflow: hidden;
`;

const StyledVideo = styled.video`
  display: block;
  width: 100%;
`;

const RecordingVideo = () => {
  const recordId = useRecordId();
  const { data, loading: dataLoading } = useRecordingDetailData(recordId ?? undefined);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [loadingVideo, setLoadingVideo] = useState(false);

  useEffect(() => {
    if (!data?.recording) {
      setVideoUrl(null);
      setLoadingVideo(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoadingVideo(true);
      setVideoUrl(null);
      try {
        const localUrl = data.recording.videoFile?.[0]?.url;
        if (localUrl) {
          if (!cancelled) {
            setVideoUrl(localUrl);
          }
        } else if (data.recording.botId) {
          const url = await fetchVideoUrl(data.recording.botId);
          if (!cancelled && url) setVideoUrl(url);
        }
      } catch {
        // video unavailable
      } finally {
        if (!cancelled) setLoadingVideo(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [data]);

  if (dataLoading || loadingVideo) return <StyledWidgetRoot><StyledLoading>Loading video...</StyledLoading></StyledWidgetRoot>;
  if (!videoUrl) return <StyledWidgetRoot><StyledEmpty>No video available</StyledEmpty></StyledWidgetRoot>;

  return (
    <StyledWidgetRoot>
      <StyledVideoWrapper>
        <StyledVideo controls>
          <source src={videoUrl} type="video/mp4" />
        </StyledVideo>
      </StyledVideoWrapper>
    </StyledWidgetRoot>
  );
};

export default defineFrontComponent({
  universalIdentifier: RECORDING_VIDEO_FRONT_COMPONENT_ID,
  name: 'recording-video-player',
  description: 'Video player for a recording',
  component: RecordingVideo,
});

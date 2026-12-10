import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { VideoPlayer } from '@/components/video-player';
import { openedVideo } from '@/lib/video';

/** Opened from a video's poster (components/post-media), which hands it over in memory (lib/video). */
export default function VideoScreen() {
  const [video] = useState(openedVideo);
  useEffect(() => {
    if (!video) router.back();
  }, [video]);
  return video ? <VideoPlayer video={video} /> : null;
}

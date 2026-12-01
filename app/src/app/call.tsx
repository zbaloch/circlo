import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { CallSound, CallVideo } from '@/components/call-video';
import { Icon, type IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { callAudio } from '@/lib/call-audio';
import { callStatus, endCall, switchCamera, toggleCamera, toggleMute, toggleSpeaker, useCall } from '@/lib/calls';
import { showAlert } from '@/lib/dialog';

/**
 * The call screen (PLAN.md "Calls"), WhatsApp/FaceTime style: their picture full screen when their camera is on (else
 * their photo and name), mine small in a corner, the status (Calling…, 0:42, Call ended), and Speaker, Camera, Switch
 * camera, Mute and End. Going back keeps the call going (a bar on top brings you back here).
 */
export default function CallScreen() {
  const call = useCall();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  // Nothing to show once the call has gone (or a link opened this screen without one).
  useEffect(() => {
    if (call.phase === 'idle' || call.phase === 'incoming') {
      if (router.canGoBack()) router.back();
      else router.replace('/');
    }
  }, [call.phase]);

  const person = call.person;
  const theirVideo = call.remoteCamera && call.remote && call.remote.getVideoTracks().length > 0;
  const over = call.phase === 'ended';
  const camera = () =>
    void toggleCamera().then((problem) => {
      if (problem) showAlert('Camera', problem);
    });

  return (
    <View className="flex-1 bg-black">
      <CallSound stream={call.remote} />
      {theirVideo && call.remote ? <CallVideo stream={call.remote} className="absolute inset-0" /> : null}
      <SafeAreaView className="flex-1 justify-between">
        <View className="flex-row items-center px-4 pt-2">
          <Pressable accessibilityRole="button" accessibilityLabel="Back to Circlo (the call goes on)" hitSlop={10} onPress={() => router.back()} className="p-2 active:opacity-60">
            <Icon name="chevron-down" size={26} color="#FFFFFF" />
          </Pressable>
          <View className="flex-1" />
        </View>

        {theirVideo ? (
          <View className="items-center gap-1 px-6">
            <Text className="text-xl font-bold text-white">{person?.name ?? ''}</Text>
            <Text className="text-base text-white/80">{callStatus(call, now)}</Text>
          </View>
        ) : (
          <View className="items-center gap-4 px-6">
            <Avatar size="xl" id={person?.userId} name={person?.name} uri={person?.avatarUrl} />
            <Text className="text-center text-3xl font-bold text-white">{person?.name ?? ''}</Text>
            <Text accessibilityLiveRegion="polite" className="text-lg text-white/80">
              {callStatus(call, now)}
            </Text>
          </View>
        )}

        <View className="gap-6 px-6 pb-6">
          {call.cameraOn && call.localVideo ? (
            <View className="absolute -top-56 right-4 h-48 w-32 overflow-hidden rounded-2xl border border-white/30">
              <CallVideo stream={call.localVideo} mirror={call.facing === 'user'} onTop className="h-full w-full" />
            </View>
          ) : null}
          <View className="flex-row items-center justify-center gap-5">
            {callAudio.hasSpeakerChoice ? (
              <Round icon="volume-high" label={call.speaker ? 'Speaker on' : 'Speaker off'} on={call.speaker} disabled={over} onPress={toggleSpeaker} />
            ) : null}
            <Round icon={call.cameraOn ? 'videocam' : 'videocam-off'} label={call.cameraOn ? 'Turn camera off' : 'Turn camera on'} on={call.cameraOn} disabled={over} onPress={camera} />
            {call.cameraOn ? <Round icon="camera-reverse" label="Switch camera" disabled={over} onPress={() => void switchCamera()} /> : null}
            <Round icon={call.muted ? 'mic-off' : 'mic'} label={call.muted ? 'Unmute' : 'Mute'} on={call.muted} disabled={over} onPress={toggleMute} />
          </View>
          <View className="items-center">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="End call"
              disabled={over}
              onPress={endCall}
              className={`h-16 w-16 items-center justify-center rounded-full bg-danger-fill active:opacity-80 ${over ? 'opacity-40' : ''}`}>
              <Icon name="call-end" size={28} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

/** A round button on the call screen; white when on. */
function Round({ icon, label, on = false, disabled = false, onPress }: { icon: IconName; label: string; on?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`h-14 w-14 items-center justify-center rounded-full active:opacity-70 ${on ? 'bg-white' : 'bg-white/20'} ${disabled ? 'opacity-40' : ''}`}>
      <Icon name={icon} size={24} color={on ? '#000000' : '#FFFFFF'} weight={on ? 'fill' : undefined} />
    </Pressable>
  );
}

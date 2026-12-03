import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { CallGrid, showsPicture } from '@/components/call-grid';
import { CallSound, CallVideo } from '@/components/call-video';
import { SelfView } from '@/components/self-view';
import { Icon, type IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { callAudio } from '@/lib/call-audio';
import { callName, callStatus, endCall, switchCamera, toggleCamera, toggleMute, toggleSpeaker, useCall } from '@/lib/calls';
import { showAlert } from '@/lib/dialog';
import { callChromeHidesItself } from '@/lib/pip';

/**
 * The call screen (PLAN.md "Calls"), WhatsApp/FaceTime style: their picture full screen when their camera is on (else
 * their photo and name, large, in the middle), mine small in a corner that can be dragged out of the way, the status
 * (Calling…, 0:42, Call ended), and Speaker, Camera, Switch camera, Mute and End. Going back keeps the call going (a
 * bar on top brings you back here).
 *
 * Owner 2026-12-02: once their picture shows, their name moves out of the middle to a small line at the top, and a
 * tap on the picture hides the buttons and the name (they hide by themselves after a few seconds; never with a
 * screen reader on). A group call (owner 2026-12-02) shows the others as tiles, each with their picture or photo
 * (components/call-grid), and the group's title at the top.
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
  const tiles = call.group && call.people.length > 0;
  const theirVideo = call.group ? call.people.some(showsPicture) : !!(call.remoteCamera && call.remote && call.remote.getVideoTracks().length > 0);
  const over = call.phase === 'ended';
  const [screenReader, setScreenReader] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader, () => undefined);
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    return () => sub.remove();
  }, []);
  const hides = callChromeHidesItself({ phase: call.phase, theirVideo }) && !screenReader;
  const [chrome, setChrome] = useState(true);
  // Their picture just came on (or went): the buttons show again, and hide after a moment.
  const [hidesBefore, setHidesBefore] = useState(hides);
  if (hides !== hidesBefore) {
    setHidesBefore(hides);
    setChrome(true);
  }
  useEffect(() => {
    if (!hides || !chrome) return;
    const timer = setTimeout(() => setChrome(false), 5_000);
    return () => clearTimeout(timer);
  }, [hides, chrome]);
  const shown = chrome || !hides;
  const camera = () =>
    void toggleCamera().then((problem) => {
      if (problem) showAlert('Camera', problem);
    });
  const name = callName(call);
  // The name and the time go small, at the top, once there's something to look at.
  const small = theirVideo || tiles;

  return (
    <View className="flex-1 bg-black">
      {call.group ? null : <CallSound stream={call.remote} />}
      {tiles ? <CallGrid people={call.people} /> : null}
      {!call.group && theirVideo && call.remote ? <CallVideo stream={call.remote} className="absolute inset-0 h-full w-full" /> : null}
      {theirVideo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shown ? 'Hide the buttons' : 'Show the buttons'}
          onPress={() => setChrome((c) => !c)}
          className="absolute inset-0"
        />
      ) : null}
      <SafeAreaView className="pointer-events-box-none flex-1 justify-between">
        <View className={`pointer-events-box-none flex-row items-center gap-1 px-4 pt-2 ${shown ? '' : 'opacity-0'}`}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Circlo (the call goes on)"
            hitSlop={10}
            disabled={!shown}
            onPress={() => router.back()}
            className="p-2 active:opacity-60">
            <Icon name="chevron-down" size={26} color="#FFFFFF" />
          </Pressable>
          {small ? (
            <View className="flex-shrink flex-row items-center gap-2 rounded-full bg-black/40 px-3 py-1">
              <Text numberOfLines={1} className="flex-shrink text-base font-semibold text-white">
                {name}
              </Text>
              <Text className="text-sm text-white/80">{callStatus(call, now)}</Text>
            </View>
          ) : null}
        </View>

        {small ? (
          <View className="pointer-events-none" />
        ) : (
          <View className="items-center gap-4 px-6">
            {call.group ? (
              <Avatar size="xl" id={call.chatId ?? undefined} name={name} />
            ) : (
              <Avatar size="xl" id={person?.userId} name={person?.name} uri={person?.avatarUrl} />
            )}
            <Text className="text-center text-3xl font-bold text-white">{name}</Text>
            <Text accessibilityLiveRegion="polite" className="text-lg text-white/80">
              {callStatus(call, now)}
            </Text>
          </View>
        )}

        <View className={`gap-6 px-6 pb-6 ${shown ? 'pointer-events-box-none' : 'pointer-events-none opacity-0'}`}>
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
              accessibilityLabel={call.group ? 'Leave call' : 'End call'}
              disabled={over}
              onPress={endCall}
              className={`h-16 w-16 items-center justify-center rounded-full bg-danger-fill active:opacity-80 ${over ? 'opacity-40' : ''}`}>
              <Icon name="call-end" size={28} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
      {call.cameraOn && call.localVideo ? <SelfView stream={call.localVideo} mirror={call.facing === 'user'} buttons={shown} /> : null}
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

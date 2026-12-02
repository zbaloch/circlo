import { router, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { answerCall, callName, callStatus, declineCall, inCall, useCall, watchCalls } from '@/lib/calls';
import { showAlert } from '@/lib/dialog';
import { CALLS_ENABLED } from '@/lib/features';
import { useSession } from '@/lib/session';

/**
 * Calls over the whole signed-in app (root layout): watches for calls, shows an incoming call over any screen, and
 * while on a call away from the call screen, a bar on top to go back to it.
 */
export function CallLayer() {
  const session = useSession();
  const signedIn = session.status === 'signedIn';
  useEffect(() => (CALLS_ENABLED && signedIn ? watchCalls() : undefined), [signedIn]);
  const call = useCall();
  const pathname = usePathname();
  if (!CALLS_ENABLED || !signedIn) return null;
  // The phone's own screen rings for it (lib/system-calls); Circlo's is for the web app and phones without it.
  if (call.phase === 'incoming') return call.onPhone ? null : <IncomingCall />;
  if (inCall(call) && pathname !== '/call') return <CallBar />;
  return null;
}

/**
 * Someone's calling: photo, name, voice or video, Decline and Accept. The phone rings and vibrates meanwhile. A group
 * call: the group's title, and who's calling.
 */
function IncomingCall() {
  const call = useCall();
  const person = call.person;
  const answer = (camera: boolean) =>
    void answerCall(camera).then((problem) => {
      if (problem) showAlert('Call', problem);
    });
  return (
    <View className="absolute inset-0 z-50 bg-black">
      <SafeAreaView className="flex-1">
        <View className="flex-1 items-center justify-between py-16">
          <View className="items-center gap-4 px-6">
            <Avatar size="xl" id={person?.userId} name={person?.name} uri={person?.avatarUrl} />
            <Text className="text-center text-3xl font-bold text-white">{callName(call)}</Text>
            <Text className="text-center text-lg text-white/80">
              {call.group ? `${person?.name ?? 'Someone'} · Group ${call.video ? 'video' : 'voice'} call` : call.video ? 'Circlo video call' : 'Circlo voice call'}
            </Text>
          </View>
          <View className="w-full gap-6 px-10">
            <View className="flex-row items-start justify-between">
              <View className="items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Decline"
                  onPress={() => declineCall()}
                  className="h-16 w-16 items-center justify-center rounded-full bg-danger-fill active:opacity-80">
                  <Icon name="call-end" size={28} color="#FFFFFF" />
                </Pressable>
                <Text className="text-sm text-white">Decline</Text>
              </View>
              <View className="items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Accept"
                  onPress={() => answer(true)}
                  className="h-16 w-16 items-center justify-center rounded-full bg-success active:opacity-80 dark:bg-success-dark">
                  <Icon name={call.video ? 'videocam' : 'call'} size={28} color="#FFFFFF" />
                </Pressable>
                <Text className="text-sm text-white">Accept</Text>
              </View>
            </View>
            {call.video ? (
              <Pressable accessibilityRole="button" onPress={() => answer(false)} className="items-center py-2 active:opacity-60">
                <Text className="text-base font-semibold text-white">Answer without video</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

/** On a call, somewhere else in the app: "On a call with Sara · 1:12" (or a group's title); tap to go back to it. */
function CallBar() {
  const call = useCall();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <SafeAreaView edges={['top']} className="absolute left-0 right-0 top-0 z-50 bg-success dark:bg-success-dark">
      <Pressable accessibilityRole="button" accessibilityLabel="Back to the call" onPress={() => router.push('/call')} className="flex-row items-center justify-center gap-2 py-2 active:opacity-80">
        <Icon name="call" size={16} color="#FFFFFF" />
        <Text numberOfLines={1} className="text-sm font-semibold text-white">
          {`On a call with ${callName(call)} · ${callStatus(call, now)}`}
        </Text>
      </Pressable>
    </SafeAreaView>
  );
}

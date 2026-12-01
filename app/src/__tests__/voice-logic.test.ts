import { audioOwner, claimAudio, releaseAudio } from '@/lib/audio-focus';
import { mediaWord, quoteLines, quoteOf } from '@/lib/messaging';
import { getPlayerState, playEpisode, stopPodcast } from '@/lib/podcast-player';
import { getVoiceState, nextVoiceRate, playVoice, seekVoice, setVoiceRate, stopVoice, toggleVoice } from '@/lib/voice-player';

// Stand-ins for expo-audio's players: each records what Circlo asks of it and lets a test send status updates.
type Status = { isLoaded: boolean; playing: boolean; isBuffering: boolean; currentTime: number; duration: number; didJustFinish: boolean };
type FakePlayer = ReturnType<typeof mockFakePlayer>;
function mockFakePlayer() {
  const p = {
    listener: null as ((s: Status) => void) | null,
    addListener: jest.fn((_e: string, l: (s: Status) => void) => {
      p.listener = l;
      return { remove: jest.fn() };
    }),
    replace: jest.fn(),
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn(async (_s: number) => {}),
    setPlaybackRate: jest.fn(),
    setActiveForLockScreen: jest.fn(),
    clearLockScreenControls: jest.fn(),
    remove: jest.fn(),
  };
  return p;
}
const mockPlayers: FakePlayer[] = [];
jest.mock('expo-audio', () => ({
  createAudioPlayer: () => {
    const p = mockFakePlayer();
    mockPlayers.push(p);
    return p;
  },
  setAudioModeAsync: async () => {},
}));
jest.mock('@/lib/storage', () => ({ getItem: async () => null, setItem: async () => {}, deleteItem: async () => {} }));

const status = (s: Partial<Status>): Status => ({ isLoaded: true, playing: true, isBuffering: false, currentTime: 0, duration: 12, didJustFinish: false, ...s });

describe('one thing plays at a time', () => {
  afterEach(async () => {
    stopVoice();
    await stopPodcast();
    mockPlayers.length = 0;
  });

  it('claiming the audio pauses whoever had it', () => {
    const podcast = jest.fn();
    const voice = jest.fn();
    claimAudio('podcast', podcast);
    claimAudio('podcast', podcast);
    expect(podcast).not.toHaveBeenCalled();
    claimAudio('voice', voice);
    expect(podcast).toHaveBeenCalledTimes(1);
    expect(audioOwner()).toBe('voice');
    releaseAudio('podcast'); // not the owner: nothing changes
    expect(audioOwner()).toBe('voice');
    releaseAudio('voice');
    expect(audioOwner()).toBeNull();
  });

  it('a voice message pauses the podcast, and the podcast pauses a voice message', async () => {
    await playEpisode({ articleId: 'e1', title: 'Ep', sourceTitle: 'Show', audioUrl: 'https://pod/e1.mp3', durationSeconds: 600, artwork: null });
    const podcast = mockPlayers[0];
    await playVoice('m1', 'https://media/voice.m4a', 12_000);
    const voice = mockPlayers[1];
    expect(podcast.pause).toHaveBeenCalled();
    expect(voice.replace).toHaveBeenCalledWith({ uri: 'https://media/voice.m4a' });
    expect(voice.play).toHaveBeenCalled();
    expect(getVoiceState()).toMatchObject({ messageId: 'm1', playing: true, duration: 12 });

    await playEpisode({ articleId: 'e1', title: 'Ep', sourceTitle: 'Show', audioUrl: 'https://pod/e1.mp3', durationSeconds: 600, artwork: null });
    expect(voice.pause).toHaveBeenCalled();
    expect(getVoiceState().playing).toBe(false);
    expect(getPlayerState().episode?.articleId).toBe('e1');
  });

  it('plays, pauses, seeks, changes speed, and goes back to the start when it ends', async () => {
    await playVoice('m1', 'https://media/a.m4a', 12_000);
    const voice = mockPlayers[0];
    voice.listener!(status({ currentTime: 4 }));
    expect(getVoiceState().position).toBe(4);
    toggleVoice('m1', 'https://media/a.m4a', 12_000);
    expect(voice.pause).toHaveBeenCalled();
    seekVoice(9);
    expect(voice.seekTo).toHaveBeenCalledWith(9);
    setVoiceRate(nextVoiceRate(getVoiceState().rate));
    expect(voice.setPlaybackRate).toHaveBeenLastCalledWith(1.5);
    voice.listener!(status({ didJustFinish: true, playing: false, currentTime: 12 }));
    expect(getVoiceState()).toMatchObject({ playing: false, position: 0 });
    expect(audioOwner()).toBeNull();

    // Another message replaces it in the same player.
    await playVoice('m2', 'https://media/b.m4a', 3_000);
    expect(voice.replace).toHaveBeenLastCalledWith({ uri: 'https://media/b.m4a' });
    expect(getVoiceState().messageId).toBe('m2');
  });

  it('speeds go 1×, 1.5×, 2×, then back to 1×', () => {
    expect([1, 1.5, 2].map(nextVoiceRate)).toEqual([1.5, 2, 1]);
  });
});

describe('a voice message without words', () => {
  it('says “Voice message” in a quote and in the inbox', () => {
    expect(mediaWord('audio')).toBe('Voice message');
    expect(mediaWord('video')).toBe('Video');
    expect(mediaWord('image')).toBe('Photo');
    const q = quoteOf({ seq: 1, messageId: 'm', senderUser: 'bo', text: '', media: [{ type: 'audio' } as never], createdAtMs: 0, mine: false });
    expect(quoteLines(q, () => 'Bo')).toEqual({ who: 'Bo', what: 'Voice message' });
  });
});

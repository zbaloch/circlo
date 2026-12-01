import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { meterHeight, VoiceRecorderBar } from '@/components/voice-recorder';
import { audioOwner, claimAudio } from '@/lib/audio-focus';

// A stand-in for expo-audio's recorder, and the state the bar reads (a test moves the clock).
const mockRecorder = {
  isRecording: false,
  uri: null as string | null,
  prepareToRecordAsync: jest.fn(async () => {}),
  record: jest.fn(() => {
    mockRecorder.isRecording = true;
  }),
  stop: jest.fn(async () => {
    mockRecorder.isRecording = false;
    mockRecorder.uri = 'file:///cache/rec.m4a';
  }),
};
let mockState = { isRecording: true, durationMillis: 0, metering: -30 as number | undefined, url: null as string | null };
const mockMode = jest.fn(async (_m: unknown) => {});
jest.mock('expo-audio', () => ({
  AudioQuality: { MEDIUM: 64 },
  IOSOutputFormat: { MPEG4AAC: 'aac ' },
  setAudioModeAsync: (m: unknown) => mockMode(m),
  useAudioRecorder: () => mockRecorder,
  useAudioRecorderState: () => mockState,
}));
const mockDiscard = jest.fn();
jest.mock('@/lib/media', () => ({ discardRecording: (u: unknown) => mockDiscard(u) }));
const mockToast = jest.fn();
jest.mock('@/lib/toast', () => ({ showToast: (m: string) => mockToast(m) }));

const at = (durationMillis: number, extra: Partial<typeof mockState> = {}) => {
  mockState = { ...mockState, durationMillis, ...extra };
};

describe('recording a voice message', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRecorder.isRecording = false;
    mockRecorder.uri = null;
    mockState = { isRecording: true, durationMillis: 0, metering: -30, url: null };
  });

  it('starts when it appears (pausing what plays), and send stops it and hands over the recording', async () => {
    const paused = jest.fn();
    claimAudio('podcast', paused);
    const onSend = jest.fn();
    const view = await render(<VoiceRecorderBar onSend={onSend} onCancel={jest.fn()} />);
    expect(paused).toHaveBeenCalled();
    expect(audioOwner()).toBe('recording');
    expect(mockMode).toHaveBeenCalledWith({ playsInSilentMode: true, allowsRecording: true });
    expect(mockRecorder.prepareToRecordAsync).toHaveBeenCalled();
    expect(mockRecorder.record).toHaveBeenCalled();

    at(4_200);
    await view.rerender(<VoiceRecorderBar onSend={onSend} onCancel={jest.fn()} />);
    expect(screen.getByText('0:04')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Send voice message'));
    expect(mockRecorder.stop).toHaveBeenCalled();
    expect(onSend).toHaveBeenCalledWith({ uri: 'file:///cache/rec.m4a', durationMs: 4_200 });

    // Gone: the loudspeaker again, and the audio is free.
    await view.unmount();
    expect(mockMode).toHaveBeenLastCalledWith({ allowsRecording: false });
    expect(audioOwner()).toBeNull();
  });

  it('the bin throws it away and sends nothing', async () => {
    const onSend = jest.fn();
    const onCancel = jest.fn();
    await render(<VoiceRecorderBar onSend={onSend} onCancel={onCancel} />);
    await fireEvent.press(screen.getByLabelText('Delete recording'));
    expect(mockDiscard).toHaveBeenCalledWith('file:///cache/rec.m4a');
    expect(onCancel).toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('under a second isn’t sent', async () => {
    const onSend = jest.fn();
    const onCancel = jest.fn();
    const view = await render(<VoiceRecorderBar onSend={onSend} onCancel={onCancel} />);
    at(600);
    await view.rerender(<VoiceRecorderBar onSend={onSend} onCancel={onCancel} />);
    await fireEvent.press(screen.getByLabelText('Send voice message'));
    expect(onSend).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
    expect(mockDiscard).toHaveBeenCalledWith('file:///cache/rec.m4a');
    expect(mockToast).toHaveBeenCalledWith(expect.stringContaining('Too short'));
  });

  it('stops by itself at 5 minutes and waits for send or the bin', async () => {
    const onSend = jest.fn();
    const view = await render(<VoiceRecorderBar onSend={onSend} onCancel={jest.fn()} />);
    mockRecorder.isRecording = true;
    at(300_000);
    await act(async () => {
      await view.rerender(<VoiceRecorderBar onSend={onSend} onCancel={jest.fn()} />);
    });
    expect(mockRecorder.stop).toHaveBeenCalled();
    expect(await screen.findByText('5 minutes is the limit')).toBeTruthy();
    expect(onSend).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Send voice message'));
    expect(onSend).toHaveBeenCalledWith({ uri: 'file:///cache/rec.m4a', durationMs: 300_000 });
  });

  it('draws the level as one of the meter’s heights', () => {
    expect(meterHeight(undefined)).toBe('h-1');
    expect(meterHeight(-80)).toBe('h-1');
    expect(meterHeight(0)).toBe('h-6');
    expect(meterHeight(-30)).toBe('h-3');
  });
});

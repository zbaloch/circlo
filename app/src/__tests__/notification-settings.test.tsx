import { fireEvent, render, screen } from '@testing-library/react-native';

import NotificationSettings from '@/app/settings/notifications';
import { setNotificationSettings } from '@/lib/me';

jest.mock('expo-router', () => ({ useFocusEffect: (f: () => void) => jest.requireActual('react').useEffect(f, []) }));
let mockPhoneOn = true;
jest.mock('@/lib/background-check', () => ({
  usesPush: true,
  backgroundChecksOn: async () => mockPhoneOn,
  notificationPermission: async () => 'granted',
  enableBackgroundChecks: jest.fn(),
  disableBackgroundChecks: jest.fn(),
}));
const mockMe = { emailNotifications: true, pushMessages: true, pushReplies: false, pushFriends: true, pushDaily: true, pushPeople: true };
jest.mock('@/lib/me', () => ({ useMe: () => mockMe, refreshMe: jest.fn(async () => mockMe), setNotificationSettings: jest.fn(async () => mockMe) }));
jest.mock('@/api/client', () => ({}));

describe('Notifications settings', () => {
  beforeEach(() => {
    mockPhoneOn = true;
    jest.mocked(setNotificationSettings).mockClear();
  });

  it('treats the phone notification and the weekly email as two separate channels', async () => {
    await render(<NotificationSettings />);
    expect(screen.getByText('Weekly email')).toBeTruthy();
    expect(screen.getByText(/separate from notifications on your phone/)).toBeTruthy();
    // Nothing says one replaces the other any more.
    expect(screen.queryByText(/instead/)).toBeNull();
    expect(screen.queryByText(/not even an email/)).toBeNull();
  });

  it('lets each kind be turned on or off, X-style, once this phone has push on', async () => {
    await render(<NotificationSettings />);
    expect(await screen.findByText('As it happens')).toBeTruthy();
    expect(screen.getByLabelText('Messages').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByLabelText('Replies').props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByText('Friend requests and new friends')).toBeTruthy();
    expect(screen.getByText('Weekly reminder')).toBeTruthy();
    expect(screen.getByText(/^Sundays around 6pm, in weeks your circles shared something/)).toBeTruthy();
    expect(screen.getByText('Security alerts')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Replies'));
    expect(setNotificationSettings).toHaveBeenCalledWith({ pushReplies: true });
    await fireEvent.press(screen.getByLabelText('Weekly reminder'));
    expect(setNotificationSettings).toHaveBeenCalledWith({ pushDaily: false });
  });

  it('turns the Rolodex’s birthdays and catch-ups off for all my phones (the server pushes them, owner 2026-12-03)', async () => {
    await render(<NotificationSettings />);
    expect(await screen.findByText('Birthdays and catch-ups')).toBeTruthy();
    expect(screen.queryByText(/Set on this phone/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Birthdays and catch-ups'));
    expect(setNotificationSettings).toHaveBeenCalledWith({ pushPeople: false });
  });

  it('says notifications name who, never what anyone wrote (owner 2026-12-02)', async () => {
    await render(<NotificationSettings />);
    expect(await screen.findByText(/say who and what kind of thing, never what anyone wrote/)).toBeTruthy();
    expect(screen.queryByText(/never say who/)).toBeNull();
  });

  it('hides the kinds while this phone has push off', async () => {
    mockPhoneOn = false;
    await render(<NotificationSettings />);
    expect(await screen.findByText('Push notifications')).toBeTruthy();
    expect(screen.queryByText('As it happens')).toBeNull();
    expect(screen.queryByText('Weekly reminder')).toBeNull();
    expect(screen.queryByText('Birthdays and catch-ups')).toBeNull();
    expect(screen.getByText('Weekly email')).toBeTruthy();
  });
});

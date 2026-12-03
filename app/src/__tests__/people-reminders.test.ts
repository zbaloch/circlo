import { cancelPeopleReminders } from '@/lib/people-reminders';

let mockScheduled: { identifier: string }[] = [];
const mockCancel = jest.fn(async (id: string) => {
  mockScheduled = mockScheduled.filter((n) => n.identifier !== id);
});
jest.mock('expo-notifications', () => ({
  getAllScheduledNotificationsAsync: async () => mockScheduled,
  cancelScheduledNotificationAsync: (id: string) => mockCancel(id),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockScheduled = [{ identifier: 'other-circlo-notification' }, { identifier: 'kit:mum:date:0' }, { identifier: 'kit:ali:due' }];
});

describe('People reminders (owner 2026-12-03: the server pushes them now)', () => {
  it('clears the ones an earlier version set on the phone, and leaves others alone', async () => {
    await cancelPeopleReminders();
    expect(mockScheduled.map((n) => n.identifier)).toEqual(['other-circlo-notification']);
    await cancelPeopleReminders();
    expect(mockCancel).toHaveBeenCalledTimes(2);
  });
});

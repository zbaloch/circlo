import { fireEvent, render, screen } from '@testing-library/react-native';

import { ApiError } from '@/api/client';
import { NewMessageScreen } from '@/app/new-message';
import type { AddressBook } from '@/lib/addressbook';

// Post actions open the Share sheet, whose comment box rises with the keyboard (native only).
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));

let mockParams: { group?: string; exclude?: string } = {};
const mockReplace = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  router: { replace: (p: unknown) => mockReplace(p), back: () => mockBack(), push: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (cb: () => void) => jest.requireActual('react').useEffect(cb, [cb]),
  Redirect: () => null,
}));
jest.mock('@/api/client', () => {
  const actual = jest.requireActual('@/api/client');
  return { ...actual, api: {} };
});
const account = { userId: 'me', handle: 'me' };
jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedIn', account }) }));
const person = (name: string, circles: number[]) => ({ status: 'accepted' as const, displayName: name, handle: name.toLowerCase(), bio: '', avatarUrl: null, circles });
const mockBook: AddressBook = {
  contacts: {
    bilal: person('Bilal', [1]),
    cy: person('Cy', [1, 4]),
    imran: person('Imran', [4]),
    dee: person('Dee', []),
  },
  circleDefs: [
    { id: 1, name: 'Family', membersVisible: true },
    { id: 4, name: 'Work', membersVisible: false },
  ],
};
jest.mock('@/lib/addressbook', () => ({ ...jest.requireActual('@/lib/addressbook'), loadAddressBook: async () => mockBook }));
const mockStart = jest.fn(async (..._a: unknown[]) => 'c1');
const mockAdd = jest.fn(async (..._a: unknown[]) => {});
jest.mock('@/lib/messaging', () => ({
  startChat: (...a: unknown[]) => mockStart(...a),
  addPeople: (...a: unknown[]) => mockAdd(...a),
}));

const row = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}`) });

// Owner 2026-12-03: a group chat is people from one of my circles (some of them, leaving others out); never two
// people from different circles. A 1:1 chat is with any friend.
describe('picking people for a chat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
  });

  it('anyone can be picked first; then only people who share one of my circles with everyone picked', async () => {
    await render(<NewMessageScreen />);
    await screen.findByText('Bilal');
    for (const n of ['Bilal', 'Cy', 'Imran', 'Dee']) expect(row(n).props.accessibilityState).toMatchObject({ disabled: false });

    await fireEvent.press(row('Bilal'));
    expect(screen.getByText('A group chat is people from one of your circles.')).toBeTruthy();
    expect(row('Cy').props.accessibilityState).toMatchObject({ disabled: false });
    expect(row('Imran').props.accessibilityState).toMatchObject({ disabled: true });
    expect(row('Dee').props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(row('Imran'));
    expect(row('Imran').props.accessibilityState).toMatchObject({ checked: false });

    await fireEvent.press(row('Cy'));
    await fireEvent.press(screen.getByText('Start group chat'));
    expect(mockStart).toHaveBeenCalledWith(account, ['bilal', 'cy']);
  });

  it('someone in two of my circles can be with either circle’s people', async () => {
    await render(<NewMessageScreen />);
    await screen.findByText('Cy');
    await fireEvent.press(row('Cy'));
    expect(row('Bilal').props.accessibilityState).toMatchObject({ disabled: false });
    expect(row('Imran').props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(row('Imran'));
    // Cy and Imran share Work only, so Bilal (Family) can't join them.
    expect(row('Bilal').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('someone in none of my circles is a 1:1 chat only', async () => {
    await render(<NewMessageScreen />);
    await screen.findByText('Dee');
    await fireEvent.press(row('Dee'));
    for (const n of ['Bilal', 'Cy', 'Imran']) expect(row(n).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText('Start chat'));
    expect(mockStart).toHaveBeenCalledWith(account, ['dee']);
  });

  it('adding to a group: only people who share a circle with everyone in it', async () => {
    mockParams = { group: 'g1', exclude: 'bilal' };
    await render(<NewMessageScreen />);
    await screen.findByText('Cy');
    expect(screen.queryByText('Bilal')).toBeNull();
    expect(row('Cy').props.accessibilityState).toMatchObject({ disabled: false });
    expect(row('Imran').props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(row('Cy'));
    await fireEvent.press(screen.getByText('Add 1'));
    expect(mockAdd).toHaveBeenCalledWith(account, 'g1', ['cy']);
  });

  it('says so in words when the server refuses a mixed group', async () => {
    mockStart.mockRejectedValueOnce(new ApiError(400, 'not_one_circle'));
    await render(<NewMessageScreen />);
    await screen.findByText('Bilal');
    await fireEvent.press(row('Bilal'));
    await fireEvent.press(row('Cy'));
    await fireEvent.press(screen.getByText('Start group chat'));
    expect(await screen.findByText('Everyone in a group chat needs to be in one of your circles together.')).toBeTruthy();
  });
});

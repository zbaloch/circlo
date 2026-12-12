import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform } from 'react-native';

import ComposeScreen from '@/app/compose';

// The drawer keeps compose mounted; each test opens it again by calling the focus callbacks the screen registered.
let mockFocus: (() => void)[] = [];
const book = (names: string[]) => ({
  v: 1,
  myEpochs: [],
  contacts: {},
  circleDefs: names.map((name, i) => ({ id: i + 1, name })),
  // Older builds pre-selected this; the composer must not.
  lastAudience: { kind: 'circles', ids: [1] },
});

jest.mock('expo-router', () => ({
  router: { back: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: (cb: () => void) => {
    mockFocus.push(cb);
  },
}));
// The keyboard spacer runs on Reanimated's native runtime, which doesn't load under jest.
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/lib/addressbook', () => ({ loadAddressBook: jest.fn() }));
jest.mock('@/lib/outbox', () => ({ enqueuePost: jest.fn() }));
jest.mock('@/lib/shelf', () => ({ ...jest.requireActual('@/lib/shelf'), searchShelf: jest.fn() }));
jest.mock('@/lib/media', () => ({ discardPicked: jest.fn(), MAX_IMAGES: 4 }));
jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedIn', account: { userId: 'me', handle: 'me' } }) }));
// Paste: the button hands over whatever the test gives it.
let mockPaste: ((m: unknown[]) => void) | undefined;
jest.mock('@/components/paste-image', () => ({
  PasteImageButton: ({ onImages }: { onImages: (m: unknown[]) => void }) => {
    mockPaste = onImages;
    return null;
  },
}));

const open = async () => {
  const callbacks = mockFocus;
  mockFocus = [];
  await act(async () => callbacks.forEach((cb) => cb()));
};
const write = async (text: string) => {
  await fireEvent.changeText(screen.getByLabelText('Post text'), text);
  await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
};

beforeEach(() => {
  mockFocus = [];
  jest.clearAllMocks();
});

describe('compose screen', () => {
  it('posts about something from the Shelf, which needs no words', async () => {
    const { loadAddressBook } = jest.requireMock('@/lib/addressbook');
    const { enqueuePost } = jest.requireMock('@/lib/outbox');
    const { searchShelf } = jest.requireMock('@/lib/shelf');
    loadAddressBook.mockResolvedValue(book(['Family']));
    searchShelf.mockResolvedValue({
      searchable: true,
      results: [{ source: 'wikidata', sourceId: 'film:Q1', title: 'Arrival', byline: null, year: 2016, cover: null }],
    });
    await render(<ComposeScreen />);
    await open();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await fireEvent.press(screen.getByRole('button', { name: 'Add from your Shelf' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Film' }));
    await fireEvent.changeText(screen.getByLabelText('Search for a film'), 'arrival');
    await fireEvent.press(await screen.findByRole('button', { name: 'Arrival, 2016' }, { timeout: 3000 }));
    expect(screen.getByLabelText('Watching: Arrival, 2016')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Watched' }));
    expect(screen.getByRole('button', { name: 'Add from your Shelf' })).toBeDisabled();

    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: /Family/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Post' }));
    expect(enqueuePost).toHaveBeenCalledWith(expect.anything(), {
      text: '',
      media: [],
      audience: { kind: 'circles', ids: [1] },
      shelf: { pick: { kind: 'film', source: 'wikidata', sourceId: 'film:Q1', title: 'Arrival', byline: null, year: 2016, cover: null }, state: 'finished' },
    });
  });

  it('a pasted image joins the post’s photos, up to four', async () => {
    const { loadAddressBook } = jest.requireMock('@/lib/addressbook');
    const { enqueuePost } = jest.requireMock('@/lib/outbox');
    const { discardPicked } = jest.requireMock('@/lib/media');
    loadAddressBook.mockResolvedValue(book(['Family']));
    await render(<ComposeScreen />);
    await open();
    const shot = (n: number) => ({ uri: `file:///cache/pasted-${n}.png`, type: 'image', width: 1170, height: 2532, mimeType: 'image/png' });
    await act(async () => mockPaste!([shot(1), shot(2), shot(3)]));
    await act(async () => mockPaste!([shot(4), shot(5)]));
    expect(discardPicked).toHaveBeenCalledWith([shot(5)]);
    expect(screen.getByText('A post can have up to 4 photos.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/4 photos/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: /Family/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Post' }));
    expect(enqueuePost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ media: [shot(1), shot(2), shot(3), shot(4)] }));
  });

  it('asks who can see the post every time, with nothing chosen up front', async () => {
    const { loadAddressBook } = jest.requireMock('@/lib/addressbook');
    const { enqueuePost } = jest.requireMock('@/lib/outbox');
    loadAddressBook.mockResolvedValue(book(['Family', 'Work']));
    await render(<ComposeScreen />);
    await open();

    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await write('Dinner at mum’s');
    expect(screen.getByText('Who can see this?')).toBeTruthy();
    expect(screen.getByText('Choose who can see this post.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Post' })).toBeDisabled();

    await fireEvent.press(screen.getByRole('checkbox', { name: /Family/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Post' }));
    expect(enqueuePost).toHaveBeenCalledWith(expect.anything(), { text: 'Dinner at mum’s', media: [], audience: { kind: 'circles', ids: [1] } });

    // The next post starts from an empty step 1, and step 2 again has nothing chosen.
    await open();
    expect(screen.getByLabelText('Post text').props.value).toBe('');
    await write('Lunch');
    expect(screen.getByRole('button', { name: 'Post' })).toBeDisabled();
  });

  it('can go back to edit the text, keeping it', async () => {
    const { loadAddressBook } = jest.requireMock('@/lib/addressbook');
    loadAddressBook.mockResolvedValue(book(['Family']));
    await render(<ComposeScreen />);
    await open();
    await write('Draft');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Post text').props.value).toBe('Draft');
  });

  it('shows a circle made since it was last opened', async () => {
    const { loadAddressBook } = jest.requireMock('@/lib/addressbook');
    loadAddressBook.mockResolvedValueOnce(book(['Family'])).mockResolvedValue(book(['Family', 'Book club']));
    await render(<ComposeScreen />);
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    await open();
    await write('Next meeting?');
    expect(screen.getByText('Book club')).toBeTruthy();
  });

  it('keeps the photo and camera buttons above the keyboard on phones, and right under the text on the web', async () => {
    const { loadAddressBook } = jest.requireMock('@/lib/addressbook');
    loadAddressBook.mockResolvedValue(book(['Family']));
    await render(<ComposeScreen />);
    await open();
    expect(within(screen.getByTestId('compose-body')).queryByLabelText('Add photos or video')).toBeNull();
    expect(screen.getByLabelText('Add photos or video')).toBeTruthy();

    const os = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      await render(<ComposeScreen />);
      await open();
      expect(within(screen.getByTestId('compose-body')).getByLabelText('Add photos or video')).toBeTruthy();
    } finally {
      os.restore();
    }
  });
});

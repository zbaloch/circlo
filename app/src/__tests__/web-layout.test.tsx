import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AppFrame } from '@/components/app-frame';
import { DRAWER_ITEMS } from '@/components/app-drawer';
import { WebSidebar, isSidebarPage, sidebarHref } from '@/components/web-sidebar';
import { TABS } from '@/lib/tabs';
import { SIDEBAR_FROM, SIDEBAR_LABELS_FROM, sidebarFor } from '@/lib/web-layout';

const mockSession: { status: string; account?: { userId: string; handle: string }; signOut: jest.Mock } = {
  status: 'signedIn',
  account: { userId: 'u', handle: 'me' },
  signOut: jest.fn(),
};
jest.mock('@/lib/session', () => ({ useSession: () => mockSession }));
let mockSidebar: 'none' | 'icons' | 'full' = 'full';
jest.mock('@/lib/web-layout', () => ({ ...jest.requireActual('@/lib/web-layout'), useSidebar: () => mockSidebar }));
let mockPath = '/';
const mockRouter = { navigate: jest.fn(), push: jest.fn(), dismissAll: jest.fn(), canDismiss: jest.fn(() => false) };
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  usePathname: () => mockPath,
}));
jest.mock('@/lib/me', () => ({ useMe: () => ({ name: 'Me', avatarUrl: undefined }) }));
jest.mock('@/lib/background-check', () => ({}));
const mockShowAlert = jest.fn();
jest.mock('@/lib/dialog', () => ({ showAlert: (...a: unknown[]) => mockShowAlert(...a) }));
jest.mock('@/lib/reading', () => ({ readingHasNew: async () => false }));
jest.mock('@/lib/tabs', () => ({ ...jest.requireActual('@/lib/tabs'), useTabDots: () => ({ notifications: true }) }));

beforeEach(() => {
  mockSidebar = 'full';
  mockPath = '/';
  mockSession.status = 'signedIn';
  jest.clearAllMocks();
  mockRouter.canDismiss.mockReturnValue(false);
});

describe('web layout (owner 2026-12-07: a left sidebar on tablets and computers)', () => {
  it('the phone apps and narrow browsers keep the bottom tabs; wider browsers get the sidebar, with labels from lg', () => {
    expect(sidebarFor(1920, false)).toBe('none'); // phones and iPads in the app never get it
    expect(sidebarFor(390, true)).toBe('none');
    expect(sidebarFor(SIDEBAR_FROM - 1, true)).toBe('none');
    expect(sidebarFor(SIDEBAR_FROM, true)).toBe('icons');
    expect(sidebarFor(SIDEBAR_LABELS_FROM - 1, true)).toBe('icons');
    expect(sidebarFor(SIDEBAR_LABELS_FROM, true)).toBe('full');
    expect(sidebarFor(3840, true)).toBe('full');
  });

  it('the sidebar holds the tabs, then everything in the drawer, then Post and me', async () => {
    await render(<WebSidebar mode="full" />);
    for (const label of [...TABS.map((t) => t.label), ...DRAWER_ITEMS.map((i) => i.label)]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Post' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Account menu' })).toBeTruthy();
    // Log out waits in my account's menu, as on X (owner 2026-12-08).
    expect(screen.queryByRole('button', { name: 'Log out @me' })).toBeNull();
  });

  it('marks the current page and new things, and has labels for screen readers when it shows icons only', async () => {
    mockPath = '/people';
    await render(<WebSidebar mode="icons" />);
    expect(screen.queryByText('People')).toBeNull();
    expect(screen.getByRole('link', { name: 'People' }).props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByRole('link', { name: 'Home' }).props.accessibilityState).toEqual({ selected: false });
    expect(screen.getByRole('link', { name: 'Notifications, new' })).toBeTruthy();
  });

  it('goes to a tab from any screen, closing the screens above the tabs', async () => {
    mockPath = '/settings';
    mockRouter.canDismiss.mockReturnValue(true);
    await render(<WebSidebar mode="full" />);
    await fireEvent.press(screen.getByRole('link', { name: 'People' }));
    expect(mockRouter.dismissAll).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith('/people');
    await fireEvent.press(screen.getByRole('link', { name: 'Shelf' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/shelf');
  });

  it('has Search after the tabs (owner 2026-12-31)', async () => {
    mockPath = '/';
    await render(<WebSidebar mode="full" />);
    const names = screen.getAllByRole('link').map((l) => l.props.accessibilityLabel as string);
    expect(names.indexOf('Search')).toBe(TABS.length);
    await fireEvent.press(screen.getByRole('link', { name: 'Search' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/search');
  });

  it('does nothing for the page already open', async () => {
    mockPath = '/shelf';
    await render(<WebSidebar mode="full" />);
    await fireEvent.press(screen.getByRole('link', { name: 'Shelf' }));
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });

  it('logs out from my account’s menu, and asks first (owner 2026-12-07)', async () => {
    await render(<WebSidebar mode="full" />);
    await fireEvent.press(screen.getByRole('button', { name: 'Account menu' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Log out @me' }));
    expect(screen.queryByRole('button', { name: 'Log out @me' })).toBeNull();
    expect(mockSession.signOut).not.toHaveBeenCalled();
    const [title, , buttons] = mockShowAlert.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
    expect(title).toBe('Log out of Circlo?');
    buttons.find((b) => b.text === 'Log out')?.onPress?.();
    expect(mockSession.signOut).toHaveBeenCalledTimes(1);
  });

  // Owner 2026-12-07: the sidebar's own pages need no back arrow beside it; the pages under them keep theirs.
  it('knows which screens are the sidebar’s own pages', () => {
    for (const name of ['search', 'profile', 'shelf/index', 'rolodex/index', 'todos/index', 'feeds/index', 'import/index', 'settings/index']) {
      expect(isSidebarPage(name)).toBe(true);
    }
    for (const name of ['settings/display', 'todos/[id]', 'rolodex/[id]', 'feeds/add', 'import/instagram', 'post/[id]', 'friend/[id]', 'compose']) {
      expect(isSidebarPage(name)).toBe(false);
    }
  });

  it('knows each tab’s address', () => {
    expect(TABS.map((t) => sidebarHref(t.name))).toEqual(['/', '/people', '/notifications', '/messages']);
  });

  it('puts the sidebar beside the app when signed in on a wide screen, and not otherwise', async () => {
    const view = await render(
      <AppFrame>
        <Text>inside</Text>
      </AppFrame>,
    );
    expect(screen.getByText('inside')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Post' })).toBeTruthy();

    mockSidebar = 'none';
    await view.rerender(
      <AppFrame>
        <Text>inside</Text>
      </AppFrame>,
    );
    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull();

    mockSidebar = 'full';
    mockSession.status = 'signedOut';
    await view.rerender(
      <AppFrame>
        <Text>inside</Text>
      </AppFrame>,
    );
    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull();
    expect(screen.getByText('inside')).toBeTruthy();
  });
});

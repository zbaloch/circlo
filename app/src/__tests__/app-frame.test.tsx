import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AppFrame, COLUMN_CLASS, ROW_CLASS } from '@/components/app-frame';

jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedOut' }) }));
jest.mock('@/components/web-sidebar', () => ({ WebSidebar: () => null }));

describe('app frame', () => {
  it('renders the app inside it', async () => {
    await render(
      <AppFrame>
        <Text>inside</Text>
      </AppFrame>,
    );
    expect(screen.getByText('inside')).toBeTruthy();
  });

  it('limits the width only on the web, so the phone apps stay full width', () => {
    const classes = [...Object.values(ROW_CLASS), COLUMN_CLASS].join(' ').split(' ');
    const widthClasses = classes.filter((c) => /max-w|border-x|w-full|overflow|self-center/.test(c));
    expect(widthClasses.length).toBeGreaterThan(0);
    for (const c of widthClasses) expect(c.startsWith('web:')).toBe(true);
    expect(ROW_CLASS.none).toContain('web:max-w-[600px]');
    // Sidebar (88px icons, 280px with names) + the 600px column: never the whole of a big screen.
    expect(ROW_CLASS.icons).toContain('web:max-w-[688px]');
    expect(ROW_CLASS.full).toContain('web:max-w-[880px]');
    // The closed drawer waits just past the column's left edge: clip it, as the phone's screen edge does.
    expect(COLUMN_CLASS).toContain('web:overflow-hidden');
  });
});

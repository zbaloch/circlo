import { render } from '@testing-library/react-native';

import { Icon, type IconName } from '@/components/ui/icon';

// Owner 2026-12-02: Hugeicons (the free Stroke Rounded set) in place of Phosphor, every icon name kept.

const NAMES: IconName[] = ['heart', 'heart-outline', 'home', 'home-outline', 'star', 'play', 'close', 'chatbubble-outline', 'warning-outline', 'videocam-off'];

/** The props of every shape the icon drew. */
function shapes(json: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const node = n as { type?: string; props?: Record<string, unknown>; children?: unknown };
    if (node.props && 'd' in node.props) out.push(node.props);
    walk(node.children);
  };
  walk(json);
  return out;
}

describe('icons', () => {
  it('draws each name', async () => {
    for (const name of NAMES) {
      const view = await render(<Icon name={name} />);
      expect(shapes(view.toJSON()).length).toBeGreaterThan(0);
    }
  });

  it('a liked heart is filled in; the outline isn’t', async () => {
    // Each shape lists the attributes it sets itself; a filled one sets its fill.
    const sets = (p: Record<string, unknown>) => (p.propList as string[] | undefined) ?? [];
    const liked = shapes((await render(<Icon name="heart" color="#E0245E" />)).toJSON());
    expect(liked.every((p) => sets(p).includes('fill'))).toBe(true);
    const outline = shapes((await render(<Icon name="heart-outline" />)).toJSON());
    expect(outline.some((p) => sets(p).includes('fill'))).toBe(false);
  });

  it('can be named for screen readers', async () => {
    const view = await render(<Icon name="star" accessibilityLabel="Rated" />);
    expect(view.getByLabelText('Rated')).toBeTruthy();
  });
});

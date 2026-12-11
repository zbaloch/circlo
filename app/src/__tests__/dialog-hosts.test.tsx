import { act, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';

import { Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { DialogHost } from '@/components/ui/dialog-host';
import { dismissDialog, showAlert } from '@/lib/dialog';

jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));

/**
 * A dialog opened from a bottom sheet shows inside the sheet (its inline host), never as a second Modal stacked with
 * the sheet's, which could leave an invisible layer that swallows every tap. Only the newest host draws it.
 */
describe('dialog hosts', () => {
  afterEach(() => act(() => dismissDialog()));

  it('draws the dialog once, in the newest host, and falls back to the root when the sheet goes', async () => {
    const tree = (sheet: boolean) => (
      <View>
        <DialogHost />
        {sheet ? (
          <View testID="sheet">
            <DialogHost inline />
          </View>
        ) : null}
      </View>
    );
    const r = await render(tree(true));
    await act(() => showAlert('Add Ana to Family?', 'Ana will see posts to Family.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Add' }]));
    expect(screen.getAllByText('Add Ana to Family?')).toHaveLength(1);
    expect(screen.getByTestId('sheet')).toContainElement(screen.getByText('Add Ana to Family?'));

    // The sheet closes while the dialog is up: the root host takes it over.
    await r.rerender(tree(false));
    expect(screen.getAllByText('Add Ana to Family?')).toHaveLength(1);
  });

  // Owner 2026-12-02: "Remove from Shelf" asked from the item's sheet showed an error: the sheet had no host, so the
  // dialog went to the root's Modal, stacked with the sheet's. Every Sheet hosts its own dialogs.
  it('shows a dialog opened from any Sheet inside that sheet', async () => {
    await render(
      <View>
        <DialogHost />
        <Sheet visible title="Project Hail Mary" onClose={() => {}}>
          <Text>Remove from Shelf</Text>
        </Sheet>
      </View>,
    );
    await act(() => showAlert('Remove Project Hail Mary?', 'Posts about it stay.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove' }]));
    expect(screen.getAllByText('Remove Project Hail Mary?')).toHaveLength(1);
    expect(screen.getByTestId('sheet-panel')).toContainElement(screen.getByText('Remove Project Hail Mary?'));
  });
});

// Owner 2026-12-11 (impeccable audit): a menu of several actions was a stack of filled red pills. A menu is rows, red
// text for the destructive ones; only a confirmation (one action and Cancel) keeps a filled button.
describe('menus and confirmations', () => {
  afterEach(() => act(() => dismissDialog()));

  it('several actions are rows, with no filled buttons', async () => {
    await render(<DialogHost />);
    await act(() =>
      showAlert('Message', undefined, [
        { text: 'Reply' },
        { text: 'Delete for me', style: 'destructive' },
        { text: 'Report message', style: 'destructive' },
        { text: 'Cancel', style: 'cancel' },
      ]),
    );
    expect(screen.getAllByTestId('dialog-row').map((r) => r.props.accessibilityLabel)).toEqual(['Reply', 'Delete for me', 'Report message', 'Cancel']);
    expect(screen.queryAllByTestId('dialog-button')).toHaveLength(0);
  });

  it('one action and Cancel is a confirmation, with buttons', async () => {
    await render(<DialogHost />);
    await act(() => showAlert('Delete this chat?', 'Bilal still has it.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive' }]));
    expect(screen.getAllByTestId('dialog-button')).toHaveLength(2);
    expect(screen.queryAllByTestId('dialog-row')).toHaveLength(0);
  });
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { EditShelfDetailsSheet } from '@/components/edit-shelf-details-sheet';
import { canEditDetails, detailsProblem, type ShelfEntry } from '@/lib/shelf';

jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/ui/dialog-host', () => ({ DialogHost: () => null }));
const mockEdit = jest.fn();
jest.mock('@/api/client', () => {
  class ApiError extends Error {
    code: string;
    constructor(_status: number, code: string) {
      super(code);
      this.code = code;
    }
  }
  return { ApiError, API_URL: 'http://api', api: {}, ok: (x: unknown) => x };
});
jest.mock('@/lib/shelf', () => ({
  ...jest.requireActual('@/lib/shelf'),
  editShelfItemDetails: (...a: unknown[]) => mockEdit(...a),
}));

const typed: ShelfEntry = {
  itemId: 'i1',
  kind: 'book',
  state: 'now',
  title: 'Dun',
  byline: 'Frank Herbrt',
  year: null,
  cover: null,
  postId: null,
  updatedAtMs: 0,
};

// Owner 2026-12-08: "add the ability to edit shelf items which i have custom added and not selected from a service".
describe('editing something I added to my Shelf by name', () => {
  beforeEach(() => mockEdit.mockReset());

  it('only what I typed: a catalogue entry’s details are the catalogue’s', () => {
    expect(canEditDetails(typed)).toBe(true);
    expect(canEditDetails({ ...typed, source: 'openlibrary' })).toBe(false);
    // Someone else's (no item id).
    expect(canEditDetails({ ...typed, itemId: undefined })).toBe(false);
  });

  it('needs a title, and a year that is one', () => {
    expect(detailsProblem({ title: ' ', year: '' })).toBeTruthy();
    expect(detailsProblem({ title: 'Dune', year: '' })).toBeNull();
    expect(detailsProblem({ title: 'Dune', year: '1965' })).toBeNull();
    expect(detailsProblem({ title: 'Dune', year: '0' })).toBeTruthy();
  });

  it('starts from its details and saves the new ones', async () => {
    const saved = jest.fn();
    mockEdit.mockResolvedValue({ ...typed, title: 'Dune', byline: 'Frank Herbert', year: 1965 });
    await render(<EditShelfDetailsSheet entry={typed} onClose={() => {}} onSaved={saved} />);
    expect(screen.getByLabelText('Title').props.value).toBe('Dun');
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState.disabled).toBe(true);
    await fireEvent(screen.getByLabelText('Title'), 'changeText', 'Dune');
    await fireEvent(screen.getByLabelText('Author'), 'changeText', 'Frank Herbert');
    await fireEvent(screen.getByLabelText('Year'), 'changeText', '1965');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ ...typed, title: 'Dune', byline: 'Frank Herbert', year: 1965 }));
    expect(mockEdit).toHaveBeenCalledWith('i1', { title: 'Dune', byline: 'Frank Herbert', year: '1965' });
  });

  it('says when another of the same kind already has that title', async () => {
    const { ApiError } = jest.requireMock('@/api/client');
    mockEdit.mockRejectedValue(new ApiError(409, 'already_on_shelf'));
    await render(<EditShelfDetailsSheet entry={typed} onClose={() => {}} onSaved={() => {}} />);
    await fireEvent(screen.getByLabelText('Title'), 'changeText', 'Children of Dune');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('There’s already a book called Children of Dune on your Shelf.')).toBeTruthy();
  });
});

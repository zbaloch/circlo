import { render, screen } from '@testing-library/react-native';

import { ShelfFactsRow } from '@/components/shelf-ui';
import { compactCount, factBadges, fetchShelfFacts, type ShelfFacts } from '@/lib/shelf';

// Owner 2026-12-02: "show the rating like PG, PG13, 18+… imdb ratings and rotten tomato ratings… for music can there be
// explicit indicator… for books… some sort of ratings to show if people have generally liked it". Decided: TMDB's age
// rating (my country, else the US one) and audience score, Open Library readers' ratings, Deezer's explicit flag.

const mockGet = jest.fn();
jest.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a) },
  ok: (r: { data: unknown }) => r.data,
  API_URL: 'https://api.example',
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ regionCode: 'GB' }] }));

const none: ShelfFacts = { ageRating: null, ratingCountry: null, score: null, explicit: null };

describe('Shelf facts', () => {
  beforeEach(() => mockGet.mockReset());

  it('counts compactly', () => {
    expect(compactCount(950)).toBe('950');
    expect(compactCount(1200)).toBe('1.2k');
    expect(compactCount(1000)).toBe('1k');
    expect(compactCount(48_200)).toBe('48k');
    expect(compactCount(2_400_000)).toBe('2.4M');
  });

  it('says the age rating, saying whose when it isn’t my country’s', () => {
    expect(factBadges({ ...none, ageRating: '12A', ratingCountry: 'GB' }, 'GB')).toEqual([{ key: 'rating', text: '12A', label: 'Rated 12A' }]);
    expect(factBadges({ ...none, ageRating: 'PG-13', ratingCountry: 'US' }, 'PK')).toEqual([{ key: 'rating', text: 'PG-13 (US)', label: 'Rated PG-13 in the US' }]);
  });

  it('says how much people liked it, and where', () => {
    const [film] = factBadges({ ...none, score: { value: 8.24, outOf: 10, votes: 1200, source: 'tmdb' } }, 'GB');
    expect(film).toEqual({ key: 'score', star: true, text: '8.2/10 · 1.2k ratings on TMDB', label: '8.2 out of 10 from 1200 ratings on TMDB' });
    const [book] = factBadges({ ...none, score: { value: 4.4, outOf: 5, votes: 310, source: 'openlibrary' } }, 'GB');
    expect(book.text).toBe('4.4/5 · 310 readers on Open Library');
  });

  it('marks explicit music, and says nothing about clean or unknown', () => {
    expect(factBadges({ ...none, explicit: true }, null)).toEqual([{ key: 'explicit', text: 'Explicit', label: 'Explicit' }]);
    expect(factBadges({ ...none, explicit: false }, null)).toEqual([]);
    expect(factBadges(none, null)).toEqual([]);
    expect(factBadges(null, null)).toEqual([]);
  });

  it('asks the server with my country; music by its title and artist; never for typed entries or games', async () => {
    mockGet.mockResolvedValue({ data: { ageRating: 'PG-13', ratingCountry: 'US', score: null, explicit: null } });
    await fetchShelfFacts({ kind: 'film', source: 'tmdb', sourceId: 'movie:1', title: 'Heat', byline: null });
    expect(mockGet).toHaveBeenLastCalledWith('/v1/shelf/facts', { params: { query: { source: 'tmdb', sourceId: 'movie:1', country: 'GB' } } });
    await fetchShelfFacts({ kind: 'song', source: 'musicbrainz', sourceId: 'recording:x', title: 'Something', byline: 'The Beatles' });
    expect(mockGet).toHaveBeenLastCalledWith('/v1/shelf/facts', {
      params: { query: { source: 'musicbrainz', sourceId: 'recording:x', title: 'Something', byline: 'The Beatles', country: 'GB' } },
    });
    // Asked once per entry while the app runs.
    await fetchShelfFacts({ kind: 'film', source: 'tmdb', sourceId: 'movie:1', title: 'Heat', byline: null });
    expect(mockGet).toHaveBeenCalledTimes(2);

    expect(await fetchShelfFacts({ kind: 'book', title: 'Typed by hand', byline: null })).toBeNull();
    expect(await fetchShelfFacts({ kind: 'game', source: 'igdb', sourceId: '1', title: 'Elden Ring', byline: null })).toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('shows the badges under an entry once they come, and nothing when there are none', async () => {
    mockGet.mockResolvedValueOnce({ data: { ageRating: 'TV-MA', ratingCountry: 'US', score: { value: 9.1, outOf: 10, votes: 24_000, source: 'tmdb' }, explicit: null } });
    await render(<ShelfFactsRow entry={{ kind: 'series', source: 'tmdb', sourceId: 'tv:1399', title: 'Game of Thrones' }} />);
    expect(await screen.findByLabelText('Rated TV-MA in the US')).toBeTruthy();
    expect(screen.getByText('9.1/10 · 24k ratings on TMDB')).toBeTruthy();

    mockGet.mockResolvedValueOnce({ data: { ageRating: null, ratingCountry: null, score: null, explicit: false } });
    await render(<ShelfFactsRow entry={{ kind: 'album', source: 'musicbrainz', sourceId: 'rg-abbey', title: 'Abbey Road', byline: 'The Beatles' }} />);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('shelf-facts')).toBeNull();
  });
});

import { render, screen } from '@testing-library/react-native';

import { ShelfFactsRow } from '@/components/shelf-ui';
import { compactCount, factBadges, fetchShelfFacts, type ShelfFacts } from '@/lib/shelf';

// Owner 2026-12-02: "show the rating like PG, PG13, 18+… imdb ratings and rotten tomato ratings… for music can there be
// explicit indicator… for books… some sort of ratings to show if people have generally liked it". Decided: TMDB's age
// rating (my country, else the US one) and audience score, Open Library readers' ratings, Deezer's explicit flag. Since
// 2026-12-12 films', series' and games' ratings and IMDb, Rotten Tomatoes and Metacritic scores come from Wikidata, and
// music has no facts (Deezer went with MusicBrainz).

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

  // Owner 2026-12-12: "would i get ratings like pg and the rotten tomatoes or imdb as well? … from free resources".
  it('says how much people liked it, and where: IMDb and Rotten Tomatoes for films, readers for books', () => {
    const film = factBadges({
      ...none,
      scores: [
        { value: 8.8, outOf: 10, votes: 2_800_000, source: 'imdb' },
        { value: 87, outOf: 100, votes: 364, source: 'rottentomatoes' },
      ],
    }, 'GB');
    expect(film).toEqual([
      { key: 'score-imdb', star: true, text: '8.8/10 · 2.8M ratings on IMDb', label: '8.8 out of 10 from 2800000 ratings on IMDb' },
      { key: 'score-rottentomatoes', star: false, text: '87% · 364 reviews on Rotten Tomatoes', label: '87% of 364 critics’ reviews positive on Rotten Tomatoes' },
    ]);
    const [book] = factBadges({ ...none, score: { value: 4.4, outOf: 5, votes: 310, source: 'openlibrary' } }, 'GB');
    expect(book.text).toBe('4.4/5 · 310 readers on Open Library');
    // TVmaze doesn't say from how many.
    const [series] = factBadges({ ...none, scores: [{ value: 7.7, outOf: 10, votes: 0, source: 'tvmaze' }] }, 'GB');
    expect(series).toEqual({ key: 'score-tvmaze', star: true, text: '7.7/10 on TVmaze', label: '7.7 out of 10 on TVmaze' });
    // A game: Metacritic's critics, out of 100, no star.
    const [game] = factBadges({ ...none, scores: [{ value: 96, outOf: 100, votes: 93, source: 'metacritic' }] }, 'GB');
    expect(game).toEqual({ key: 'score-metacritic', star: false, text: '96/100 · 93 reviews on Metacritic', label: '96 out of 100 from 93 critics’ reviews on Metacritic' });
    // TMDB's own rating of a film stands in when there's no IMDb score, and only then (owner 2026-12-26: TMDB is back).
    const tmdb = { value: 7, outOf: 10, votes: 6000, source: 'tmdb' as const };
    expect(factBadges({ ...none, score: tmdb, scores: [] }, 'GB').map((b) => b.text)).toEqual(['7.0/10 · 6k ratings on TMDB']);
    expect(factBadges({ ...none, score: tmdb, scores: [{ value: 7.1, outOf: 10, votes: 300_000, source: 'imdb' }] }, 'GB').map((b) => b.key)).toEqual(['score-imdb']);
    // A source this app doesn't know is left out rather than named wrongly.
    expect(factBadges({ ...none, scores: [{ value: 9, outOf: 10, votes: 5, source: 'letterboxd' as 'imdb' }] }, 'GB')).toEqual([]);
  });

  it('marks explicit music, and says nothing about clean or unknown', () => {
    expect(factBadges({ ...none, explicit: true }, null)).toEqual([{ key: 'explicit', text: 'Explicit', label: 'Explicit' }]);
    expect(factBadges({ ...none, explicit: false }, null)).toEqual([]);
    expect(factBadges(none, null)).toEqual([]);
    expect(factBadges(null, null)).toEqual([]);
  });

  it('asks the server with my country, for films, series, games and books; never for typed entries or music', async () => {
    mockGet.mockResolvedValue({ data: { ageRating: 'PG-13', ratingCountry: 'US', score: null, explicit: null, scores: [] } });
    await fetchShelfFacts({ kind: 'film', source: 'wikidata', sourceId: 'film:Q1', title: 'Heat', byline: null });
    expect(mockGet).toHaveBeenLastCalledWith('/v1/shelf/facts', { params: { query: { source: 'wikidata', sourceId: 'film:Q1', country: 'GB' } } });
    await fetchShelfFacts({ kind: 'game', source: 'wikidata', sourceId: 'game:Q2', title: 'Elden Ring', byline: 'FromSoftware' });
    expect(mockGet).toHaveBeenLastCalledWith('/v1/shelf/facts', { params: { query: { source: 'wikidata', sourceId: 'game:Q2', country: 'GB' } } });
    // Asked once per entry while the app runs.
    await fetchShelfFacts({ kind: 'film', source: 'wikidata', sourceId: 'film:Q1', title: 'Heat', byline: null });
    expect(mockGet).toHaveBeenCalledTimes(2);

    expect(await fetchShelfFacts({ kind: 'book', title: 'Typed by hand', byline: null })).toBeNull();
    expect(await fetchShelfFacts({ kind: 'song', source: 'wikidata', sourceId: 'song:Q3', title: 'Something', byline: 'The Beatles' })).toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('shows the badges under an entry once they come, and nothing when there are none', async () => {
    mockGet.mockResolvedValueOnce({
      data: {
        ageRating: '15',
        ratingCountry: 'GB',
        score: null,
        explicit: null,
        scores: [
          { value: 9.2, outOf: 10, votes: 24_000, source: 'imdb' },
          { value: 89, outOf: 100, votes: 0, source: 'rottentomatoes' },
        ],
      },
    });
    await render(<ShelfFactsRow entry={{ kind: 'series', source: 'tvmaze', sourceId: '82', title: 'Game of Thrones' }} />);
    expect(await screen.findByLabelText('Rated 15')).toBeTruthy();
    expect(screen.getByText('9.2/10 · 24k ratings on IMDb')).toBeTruthy();
    expect(screen.getByText('89% on Rotten Tomatoes')).toBeTruthy();

    mockGet.mockResolvedValueOnce({ data: { ageRating: null, ratingCountry: null, score: null, explicit: null, scores: [] } });
    await render(<ShelfFactsRow entry={{ kind: 'game', source: 'wikidata', sourceId: 'game:Q9', title: 'Untitled', byline: null }} />);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('shelf-facts')).toBeNull();
  });
});

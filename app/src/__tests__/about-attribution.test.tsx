import { render, screen } from '@testing-library/react-native';

import AboutScreen from '@/app/settings/about';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/app-version', () => ({ appVersion: () => '1.2.0' }));

describe('About', () => {
  // TVmaze's licence (CC BY-SA) asks for a link back to it. TMDB's API terms require its logo and this exact notice
  // (themoviedb.org/about/logos-attribution); films and games are TMDB's and IGDB's again since 2026-12-26.
  it('credits Shelf’s catalogues, with TMDB’s logo and notice, links to TVmaze and IGDB, and none Circlo no longer uses', async () => {
    await render(<AboutScreen />);
    expect(screen.getByText(/Open Library, films from TMDB, TV series from TVmaze \(CC BY-SA\), games from IGDB, and albums, songs\s+and things from Wikidata/)).toBeTruthy();
    expect(screen.getByText(/IMDb, Rotten Tomatoes and Metacritic scores come from Wikidata/)).toBeTruthy();
    expect(screen.getByText('TV series data from TVmaze')).toBeTruthy();
    expect(screen.getByText('Game data from IGDB')).toBeTruthy();
    expect(screen.getByLabelText('TMDB')).toBeTruthy();
    expect(screen.getByText('This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.')).toBeTruthy();
    for (const gone of [/MusicBrainz/, /Cover Art Archive/, /Deezer/]) expect(screen.queryByText(gone)).toBeNull();
  });

  // Owner 2026-12-10: every credit under one Attributions heading.
  it('puts every credit under one Attributions heading: Shelf, icons and the font', async () => {
    await render(<AboutScreen />);
    expect(screen.getByRole('header', { name: 'Attributions' })).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Shelf' })).toBeNull();
    expect(screen.queryByRole('header', { name: 'Icons' })).toBeNull();
    expect(screen.getByText('Hugeicons free set, MIT licence.')).toBeTruthy();
    expect(screen.getByText('Inter by Rasmus Andersson, SIL Open Font Licence.')).toBeTruthy();
  });
});

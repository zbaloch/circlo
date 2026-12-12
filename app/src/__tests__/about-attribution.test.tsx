import { render, screen } from '@testing-library/react-native';

import AboutScreen from '@/app/settings/about';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/app-version', () => ({ appVersion: () => '1.2.0' }));

describe('About', () => {
  // Owner 2026-12-12: films, games and music from Wikidata and TV from TVmaze instead of TMDB, IGDB and MusicBrainz;
  // TVmaze's licence (CC BY-SA) asks for a link back to it.
  it('credits Shelf’s catalogues, with a link to TVmaze, and none Circlo no longer uses', async () => {
    await render(<AboutScreen />);
    expect(screen.getByText(/Open Library.*TVmaze \(CC BY-SA\).*films, games, albums, songs and things from\s+Wikidata/)).toBeTruthy();
    expect(screen.getByText(/IMDb, Rotten Tomatoes and Metacritic scores come from Wikidata/)).toBeTruthy();
    expect(screen.getByText('TV series data from TVmaze')).toBeTruthy();
    for (const gone of [/TMDB/, /IGDB/, /MusicBrainz/, /Cover Art Archive/, /Deezer/]) expect(screen.queryByText(gone)).toBeNull();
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

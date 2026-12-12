import { render, screen } from '@testing-library/react-native';

import AboutScreen from '@/app/settings/about';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/app-version', () => ({ appVersion: () => '1.2.0' }));

describe('About', () => {
  // Owner 2026-12-12: films from Wikidata and TV from TVmaze instead of TMDB; TVmaze's licence (CC BY-SA) asks for a
  // link back to it.
  it('credits Shelf’s catalogues, with a link to TVmaze, and no longer TMDB', async () => {
    await render(<AboutScreen />);
    expect(screen.getByText(/Open Library.*Wikidata.*TVmaze \(CC BY-SA\).*MusicBrainz.*IGDB/)).toBeTruthy();
    expect(screen.getByText(/IMDb and Rotten Tomatoes scores come from Wikidata/)).toBeTruthy();
    expect(screen.getByText('TV series data from TVmaze')).toBeTruthy();
    expect(screen.queryByText(/TMDB/)).toBeNull();
    // Owner 2026-12-02: explicit music comes from Deezer, credited here.
    expect(screen.getByText(/explicit from Deezer/)).toBeTruthy();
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

import { render, screen } from '@testing-library/react-native';

import AboutScreen from '@/app/settings/about';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/app-version', () => ({ appVersion: () => '1.2.0' }));

describe('About', () => {
  // TMDB's API terms require its logo and this exact notice (themoviedb.org/about/logos-attribution).
  it('credits Shelf’s catalogues, with TMDB’s logo and its required notice', async () => {
    await render(<AboutScreen />);
    expect(screen.getByLabelText('TMDB')).toBeTruthy();
    expect(screen.getByText('This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.')).toBeTruthy();
    expect(screen.getByText(/Open Library.*MusicBrainz.*IGDB.*TMDB/)).toBeTruthy();
    // Owner 2026-12-02: explicit music comes from Deezer, credited here.
    expect(screen.getByText(/explicit from Deezer/)).toBeTruthy();
  });
});

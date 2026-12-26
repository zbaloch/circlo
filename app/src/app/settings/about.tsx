import { ScrollView, View } from 'react-native';

import { LinkRow, NavRow, Row, Section } from '@/components/settings-ui';
import { TmdbLogo } from '@/components/tmdb-logo';
import { Text } from '@/components/ui/text';
import { appVersion } from '@/lib/app-version';
import { LINKS } from '@/lib/links';

/**
 * About Circlo: why it exists (the manifesto) and the intro again, then its terms, privacy policy, child safety
 * standards and support, opened in the browser, the Attributions (Shelf's catalogues, icons, font), and which version
 * this is.
 */
export default function AboutScreen() {
  const version = appVersion();
  return (
    <ScrollView className="flex-1 bg-surface dark:bg-surface-dark" contentContainerClassName="pb-10">
      <Section>
        <LinkRow title="Why Circlo" url={LINKS.why} />
        <NavRow title="Watch the intro again" href="/intro" />
      </Section>
      <Section>
        <LinkRow title="Terms of Use" url={LINKS.terms} />
        <LinkRow title="Privacy Policy" url={LINKS.privacy} />
        <LinkRow title="Child safety standards" url={LINKS.childSafety} />
        <LinkRow title="Help and support" url={LINKS.support} />
      </Section>
      {/* Every credit in one place. Shelf's catalogues ask to be credited; TVmaze's licence (CC BY-SA) asks for a link
          back to it. TMDB's API terms require its logo (less prominent than Circlo's own marks) and this exact notice:
          themoviedb.org/about/logos-attribution. Films from TMDB and games from IGDB again since 2026-12-26. */}
      <Section title="Attributions">
        <Text className="px-4 pt-2 text-[15px] font-semibold text-ink dark:text-ink-dark">Shelf</Text>
        <Text className="px-4 pt-1 text-[15px] leading-5 text-muted dark:text-muted-dark">
          Books from Open Library, films from TMDB, TV series from TVmaze (CC BY-SA), games from IGDB, and albums, songs
          and things from Wikidata. Photos from Wikimedia Commons are credited beside them. Covers belong to their
          owners. Films’ age ratings come from TMDB; other age ratings and IMDb, Rotten Tomatoes and Metacritic scores
          come from Wikidata, and readers’ ratings from Open Library.
        </Text>
        <View className="flex-row items-center gap-3 px-4 pt-3">
          <TmdbLogo height={12} />
          <Text className="flex-1 text-[13px] leading-4 text-muted dark:text-muted-dark">
            This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.
          </Text>
        </View>
        <View className="pt-2">
          <LinkRow title="TV series data from TVmaze" url="https://www.tvmaze.com" />
          <LinkRow title="Game data from IGDB" url="https://www.igdb.com" />
        </View>
        <Text className="px-4 pt-4 text-[15px] font-semibold text-ink dark:text-ink-dark">Icons</Text>
        <Text className="px-4 pt-1 text-[15px] leading-5 text-muted dark:text-muted-dark">Hugeicons free set, MIT licence.</Text>
        <Text className="px-4 pt-4 text-[15px] font-semibold text-ink dark:text-ink-dark">Font</Text>
        <Text className="px-4 pb-4 pt-1 text-[15px] leading-5 text-muted dark:text-muted-dark">
          Inter by Rasmus Andersson, SIL Open Font Licence.
        </Text>
      </Section>
      {version ? (
        <Section>
          <Row title="Version">
            <Text accessibilityLabel={`Version ${version}`} className="text-[15px] text-muted dark:text-muted-dark">
              {version}
            </Text>
          </Row>
        </Section>
      ) : null}
    </ScrollView>
  );
}

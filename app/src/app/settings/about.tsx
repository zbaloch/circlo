import { ScrollView, View } from 'react-native';

import { LinkRow, NavRow, Row, Section } from '@/components/settings-ui';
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
          back to it (owner 2026-12-12: films, games and music from Wikidata and TV from TVmaze instead of TMDB, IGDB
          and MusicBrainz, all free for any use). */}
      <Section title="Attributions">
        <Text className="px-4 pt-2 text-[15px] font-semibold text-ink dark:text-ink-dark">Shelf</Text>
        <Text className="px-4 pt-1 text-[15px] leading-5 text-muted dark:text-muted-dark">
          Books from Open Library, TV series from TVmaze (CC BY-SA), and films, games, albums, songs and things from
          Wikidata. Photos and film posters from Wikimedia Commons are credited beside them. Covers belong to their
          owners. Age ratings and IMDb, Rotten Tomatoes and Metacritic scores come from Wikidata, and readers’ ratings
          from Open Library.
        </Text>
        <View className="pt-2">
          <LinkRow title="TV series data from TVmaze" url="https://www.tvmaze.com" />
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

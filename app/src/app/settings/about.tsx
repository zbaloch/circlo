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
      {/* Every credit in one place. Shelf's catalogues ask to be credited; TMDB's API terms require its logo (less
          prominent than Circlo's own marks) and this exact notice: themoviedb.org/about/logos-attribution. */}
      <Section title="Attributions">
        <Text className="px-4 pt-2 text-[15px] font-semibold text-ink dark:text-ink-dark">Shelf</Text>
        <Text className="px-4 pt-1 text-[15px] leading-5 text-muted dark:text-muted-dark">
          Books from Open Library, albums and songs from MusicBrainz and the Cover Art Archive, games from IGDB, films
          and TV series from TMDB, and things from Wikidata, with photos from Wikimedia Commons (each credited beside
          it). Covers belong to their owners. Age ratings and audience scores from TMDB, readers’ ratings from Open
          Library, and whether music is explicit from Deezer.
        </Text>
        <View className="flex-row items-center gap-3 px-4 pt-3">
          <TmdbLogo height={12} />
          <Text className="flex-1 text-[13px] leading-4 text-muted dark:text-muted-dark">
            This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.
          </Text>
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

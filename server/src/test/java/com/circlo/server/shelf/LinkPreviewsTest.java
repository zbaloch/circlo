package com.circlo.server.shelf;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class LinkPreviewsTest {

    private static LinkPreviews.Preview parse(String html, String at) {
        return LinkPreviews.parse(html.getBytes(StandardCharsets.UTF_8), URI.create(at), URI.create(at));
    }

    @Test
    void readsOpenGraphThenTwitterThenThePagesOwnTags() {
        LinkPreviews.Preview p = parse("""
                <html><head><title>Page title</title>
                <meta property="og:title" content=" OG  title ">
                <meta name="twitter:description" content="Twitter description">
                <meta name="twitter:image" content="img/card.png">
                </head></html>""", "https://example.com/a/page");
        assertThat(p.title()).isEqualTo("OG title");
        assertThat(p.description()).isEqualTo("Twitter description");
        // Relative pictures are made absolute against the page.
        assertThat(p.image()).isEqualTo("https://example.com/a/img/card.png");
        assertThat(p.found()).isTrue();

        LinkPreviews.Preview plain = parse("<title>Only a title</title><meta name='description' content='About it'>", "https://example.com/");
        assertThat(plain.title()).isEqualTo("Only a title");
        assertThat(plain.description()).isEqualTo("About it");
        assertThat(plain.image()).isNull();
    }

    @Test
    void keepsWhatItReadsShortAndOnlyWebPictures() {
        LinkPreviews.Preview p = parse("<title>" + "t".repeat(500) + "</title><meta property='og:description' content='" + "d".repeat(900)
                + "'><meta property='og:image' content='javascript:alert(1)'>", "https://example.com/");
        assertThat(p.title()).hasSize(LinkPreviews.MAX_TITLE);
        assertThat(p.description()).hasSize(LinkPreviews.MAX_DESCRIPTION);
        assertThat(p.image()).isNull();
        // No title at all: the site's name.
        assertThat(parse("<p>hi</p>", "https://www.example.com/x").title()).isEqualTo("example.com");
    }

    @Test
    void aSiteIsNamedByItsHost() {
        assertThat(LinkPreviews.siteName(URI.create("https://www.tweakcn.com/editor"))).isEqualTo("tweakcn.com");
        assertThat(LinkPreviews.notFound(URI.create("https://blog.example.org/post")).title()).isEqualTo("blog.example.org");
        assertThat(LinkPreviews.notFound(URI.create("https://blog.example.org/post")).found()).isFalse();
    }
}

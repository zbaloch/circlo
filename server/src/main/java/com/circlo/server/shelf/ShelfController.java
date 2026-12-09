package com.circlo.server.shelf;

import com.circlo.server.auth.TokenService;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Shelf (owner decisions 2026-11-30): searching the catalogues, my Shelf, and a person's Shelf as I may see it. My items
 * are returned only to me; anyone else's Shelf is built from the posts about it that I may see ({@link ShelfItems}).
 * Nothing searched or added is logged.
 */
@RestController
public class ShelfController {

    private final ShelfCatalogs catalogs;
    private final ShelfItems items;
    private final RateLimiter limiter;
    private final LinkPreviews previews;
    private final TransactionTemplate tx;

    public ShelfController(ShelfCatalogs catalogs, ShelfItems items, RateLimiter limiter, LinkPreviews previews, TransactionTemplate tx) {
        this.catalogs = catalogs;
        this.items = items;
        this.limiter = limiter;
        this.previews = previews;
        this.tx = tx;
    }

    private static byte[] me(Jwt jwt) {
        return Ids.bytes(TokenService.userOf(jwt));
    }

    public record SearchResult(String source, String sourceId, String title, String byline, Integer year, String cover, String coverCredit) {}

    public record SearchView(boolean searchable, List<SearchResult> results) {}

    /** Up to 10 catalogue entries for `q` (2 to 100 characters). Covers are signed Circlo links. */
    @GetMapping("/v1/shelf/search")
    public SearchView search(@AuthenticationPrincipal Jwt jwt, @RequestParam("kind") String kind, @RequestParam("q") String q) {
        if (!kind.matches(ShelfItems.KINDS)) {
            throw ApiException.badRequest("invalid_kind");
        }
        String query = q.strip();
        if (query.codePointCount(0, query.length()) < 2 || query.length() > 100) {
            throw ApiException.badRequest("invalid_query");
        }
        if (!limiter.tryAcquire("shelf-search", me(jwt), 60, 60_000)) {
            throw ApiException.rateLimited();
        }
        ShelfCatalogs.Search s = catalogs.search(kind, query);
        return new SearchView(s.searchable(), s.results().stream()
                .map(f -> new SearchResult(f.source(), f.sourceId(), f.title(), f.byline(), f.year(), items.signedCover(f.cover()), f.credit()))
                .toList());
    }

    /**
     * Facts about a catalogue entry (owner 2026-12-02): age rating in my `country` (else the US one), audience or
     * readers' score, explicit for albums and songs (looked up by `title` and `byline`). Public catalogue facts, about
     * no one; nothing about the request is kept.
     */
    @GetMapping("/v1/shelf/facts")
    public ShelfCatalogs.Facts facts(@AuthenticationPrincipal Jwt jwt, @RequestParam("source") String source,
            @RequestParam("sourceId") String sourceId, @RequestParam(value = "title", required = false) String title,
            @RequestParam(value = "byline", required = false) String byline, @RequestParam(value = "country", required = false) String country) {
        if (!source.matches(ShelfItems.SOURCES) || !sourceId.matches("[A-Za-z0-9:_-]{1,100}") || ShelfCatalogs.kindOf(source, sourceId) == null) {
            throw ApiException.badRequest("invalid_source");
        }
        if ((title != null && title.length() > 300) || (byline != null && byline.length() > 300)
                || (country != null && !country.isEmpty() && !country.matches("[A-Za-z]{2}"))) {
            throw ApiException.badRequest("invalid_request");
        }
        if (!limiter.tryAcquire("shelf-facts", me(jwt), 120, 60_000)) {
            throw ApiException.rateLimited();
        }
        return catalogs.facts(source, sourceId, title, byline, country == null || country.isEmpty() ? null : country);
    }

    /**
     * A bookmark's preview: the page's title, its line about itself and its picture (a signed Circlo link), or, when
     * the page can't be read, its site's name (`found` false). Not a web address: 400 invalid_url.
     */
    public record BookmarkPreview(String title, String description, String image, boolean found) {}

    @GetMapping("/v1/shelf/bookmarks/preview")
    public BookmarkPreview preview(@AuthenticationPrincipal Jwt jwt, @RequestParam("url") String url) {
        URI address = ShelfItems.bookmarkUrl(url);
        if (!limiter.tryAcquire("shelf-preview", me(jwt), 60, 60_000)) {
            throw ApiException.rateLimited();
        }
        LinkPreviews.Preview p = previews.of(address);
        return new BookmarkPreview(p.title(), p.description(), items.signedCover(p.image()), p.found());
    }

    /** A person's Shelf: all of mine; a connection's, without what they keep to themselves. A stranger's is empty. */
    @GetMapping("/v1/users/{userId}/shelf")
    public Map<String, List<?>> shelf(@AuthenticationPrincipal Jwt jwt, @PathVariable("userId") UUID userId) {
        return Map.of("items", items.shelfOf(me(jwt), userId));
    }

    private void writing(byte[] me) {
        if (!limiter.tryAcquire("shelf", me, 300, 3_600_000)) {
            throw ApiException.rateLimited();
        }
    }

    /**
     * Adds an item to my Shelf (seen by my connections unless Only me), or moves the one already there. 201 either way.
     * A bookmark's page is read first (usually remembered from its preview), outside the transaction.
     */
    @PostMapping("/v1/shelf")
    public ResponseEntity<ShelfItems.MyItem> add(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ShelfItems.NewItem n) {
        byte[] me = me(jwt);
        writing(me);
        boolean bookmark = n.copyOf() == null && "bookmark".equals(n.kind());
        URI url = bookmark ? ShelfItems.bookmarkUrl(n.url()) : null;
        if (bookmark && !limiter.tryAcquire("shelf-preview", me, 60, 60_000)) {
            throw ApiException.rateLimited();
        }
        LinkPreviews.Preview preview = bookmark ? previews.of(url) : null;
        ShelfItems.MyItem item = tx.execute(s -> items.mine(me, items.add(me, n, url, preview)));
        return ResponseEntity.status(HttpStatus.CREATED).body(item);
    }

    /**
     * A new state, whether it's kept from my connections, a new photo of my own, or none, my tags (all of them), or a
     * bookmark pinned to the top of my bookmarks or not; at least one.
     */
    public record ItemChange(@Pattern(regexp = ShelfItems.STATES) String state, Boolean onlyMe,
            @jakarta.validation.constraints.Pattern(regexp = "[0-9a-f]{64}") String photoKey, Boolean removePhoto,
            @Valid ShelfItems.ItemAudience audience, @Size(max = 100) List<@Size(max = 400) String> tags, Boolean pinned) {}

    /** Moves my item to Want to, Now or Finished, or keeps it from my connections (Only me) or shows it again. */
    @PatchMapping("/v1/shelf/{itemId}")
    @Transactional
    public ShelfItems.MyItem change(@AuthenticationPrincipal Jwt jwt, @PathVariable("itemId") UUID itemId, @Valid @RequestBody ItemChange c) {
        boolean removePhoto = Boolean.TRUE.equals(c.removePhoto());
        if (c.state() == null && c.onlyMe() == null && c.audience() == null && c.photoKey() == null && !removePhoto && c.tags() == null
                && c.pinned() == null) {
            throw ApiException.badRequest("nothing_to_change");
        }
        byte[] me = me(jwt);
        writing(me);
        items.change(me, itemId, c.state(), items.visibility(me, c.audience(), c.onlyMe()), c.photoKey(), removePhoto, c.tags(), c.pinned());
        return items.mine(me, itemId);
    }

    /** What I typed about something I added by name: its title, and its byline and year, which may be left empty. */
    public record ItemDetails(@NotNull @Size(max = 4 * ShelfItems.MAX_TITLE) String title, @Size(max = 4 * ShelfItems.MAX_TITLE) String byline,
            @Min(1) @Max(2100) Integer year) {}

    /**
     * Changes the title, byline and year of something I added by name (owner 2026-12-08): a catalogue entry's are the
     * catalogue's (400 `from_catalogue`), and another of my typed items of the same kind with that title is 409
     * `already_on_shelf`. Posts about it keep what they said. Someone else's item is 404.
     */
    @PutMapping("/v1/shelf/{itemId}/details")
    @Transactional
    public ShelfItems.MyItem details(@AuthenticationPrincipal Jwt jwt, @PathVariable("itemId") UUID itemId, @Valid @RequestBody ItemDetails d) {
        byte[] me = me(jwt);
        writing(me);
        items.details(me, itemId, d.title(), d.byline(), d.year());
        return items.mine(me, itemId);
    }

    /** Takes an item off my Shelf. Posts about it stay. */
    @DeleteMapping("/v1/shelf/{itemId}")
    @Transactional
    public Map<String, String> remove(@AuthenticationPrincipal Jwt jwt, @PathVariable("itemId") UUID itemId) {
        byte[] me = me(jwt);
        writing(me);
        items.remove(me, itemId);
        return Map.of("status", "removed");
    }
}

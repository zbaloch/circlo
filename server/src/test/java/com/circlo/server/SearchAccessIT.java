package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.web.Ids;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Search shows nothing a person couldn't already open (PLAN.md, version 1.4.3; owner 2026-12-31). A word that's in only
 * one thing is searched for by everyone who shouldn't see it, in All and in every tab. A failure here blocks a release.
 */
class SearchAccessIT extends IntegrationTest {

    private static final List<String> TABS = List.of("posts", "people", "messages", "shelf", "rolodex", "todos", "feeds");

    @Autowired
    private JdbcTemplate jdbc;

    private static byte[] id(Object uuid) {
        return Ids.bytes(uuid instanceof UUID u ? u : UUID.fromString((String) uuid));
    }

    private static ResponseEntity<Map<String, Object>> search(TestUser u, String q, String tab, String cursor) {
        Map<String, Object> body = new HashMap<>(Map.of("q", q));
        if (tab != null) {
            body.put("tab", tab);
        }
        if (cursor != null) {
            body.put("cursor", cursor);
        }
        return u.call("POST", "/v1/search", body);
    }

    /** Every section's hits, and that no section failed (a failure would hide a leak). */
    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> hits(TestUser u, String q, String tab) {
        ResponseEntity<Map<String, Object>> r = search(u, q, tab, null);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> s : (List<Map<String, Object>>) r.getBody().get("sections")) {
            assertThat(s.get("failed")).as(s.get("tab") + " worked").isEqualTo(false);
            List<Map<String, Object>> h = (List<Map<String, Object>>) s.get("hits");
            if (tab != null && h.isEmpty()) {
                // Nothing anywhere says there was something.
                assertThat(s.get("count")).isEqualTo(0);
                assertThat((List<Object>) s.get("filters")).isEmpty();
                assertThat(s.get("next")).isNull();
            }
            out.addAll(h);
        }
        return out;
    }

    private static void finds(TestUser u, String word, String type) {
        assertThat(hits(u, word, null)).as(u.username + " finds " + word).extracting(h -> h.get("type")).contains(type);
    }

    private static void findsNothing(TestUser u, String word) {
        assertThat(hits(u, word, null)).as(u.username + " searching " + word).isEmpty();
        for (String tab : TABS) {
            assertThat(hits(u, word, tab)).as(u.username + " searching " + word + " in " + tab).isEmpty();
        }
    }

    private static String reply(TestUser u, String post, String text, String parent) {
        Map<String, Object> body = new HashMap<>(Map.of("text", text));
        if (parent != null) {
            body.put("parentId", parent);
        }
        ResponseEntity<Map<String, Object>> r = u.call("POST", "/v1/posts/" + post + "/replies", body);
        assertThat(r.getStatusCode().value()).isEqualTo(201);
        return (String) r.getBody().get("replyId");
    }

    private static String chat(TestUser u, String name, TestUser... with) {
        Map<String, Object> body = new HashMap<>(Map.of("userIds", java.util.Arrays.stream(with).map(w -> w.userId.toString()).toList()));
        if (name != null) {
            body.put("name", name);
        }
        return (String) u.call("POST", "/v1/chats", body).getBody().get("chatId");
    }

    private static String say(TestUser u, String chat, String text) {
        ResponseEntity<Map<String, Object>> r = u.call("POST", "/v1/chats/" + chat + "/messages", Map.of("text", text));
        assertThat(r.getStatusCode().value()).isEqualTo(201);
        return (String) r.getBody().get("messageId");
    }

    @Test
    void postsFollowTheirAudience() {
        TestUser ana = user("sp_ana");
        TestUser inside = user("sp_inside");
        TestUser outside = user("sp_outside");
        TestUser stranger = user("sp_stranger");
        TestUser pending = user("sp_pending");
        ana.befriend(inside, List.of(1), List.of());
        ana.befriend(outside, List.of(2), List.of());
        String token = (String) ana.call("POST", "/v1/invites", null).getBody().get("token");
        pending.call("POST", "/v1/invites/redeem", Map.of("token", token));
        assertThat(pending.status("POST", "/v1/friends/requests", Map.of("toUserId", ana.userId.toString(), "circles", List.of()))).isEqualTo(201);

        ana.post("zebraone for everyone", "everyone", List.of());
        ana.post("zebratwo for a circle", "circles", List.of(1));
        ana.post("zebrathree for me", "onlyMe", List.of());

        for (String w : List.of("zebraone", "zebratwo", "zebrathree")) {
            finds(ana, w, "post");
            findsNothing(stranger, w);
            findsNothing(pending, w);
        }
        finds(inside, "zebraone", "post");
        finds(inside, "zebratwo", "post");
        findsNothing(inside, "zebrathree");
        finds(outside, "zebraone", "post");
        findsNothing(outside, "zebratwo");
        findsNothing(outside, "zebrathree");
        // The audience is never in a result.
        assertThat(hits(inside, "zebratwo", null).get(0)).doesNotContainKeys("audience", "circles");

        // Taken out of the circle, then put back.
        ana.inMyCircle(2, inside);
        findsNothing(inside, "zebratwo");
        ana.inMyCircle(1, inside);
        finds(inside, "zebratwo", "post");
        // The circle deleted.
        assertThat(ana.status("DELETE", "/v1/circles/1", null)).isLessThan(300);
        findsNothing(inside, "zebratwo");
        finds(ana, "zebratwo", "post");

        // Marked as spam: only its author.
        jdbc.update("UPDATE posts SET spam_at = NOW(6) WHERE body LIKE 'zebraone%'");
        findsNothing(inside, "zebraone");
        finds(ana, "zebraone", "post");
        jdbc.update("UPDATE posts SET spam_at = NULL WHERE body LIKE 'zebraone%'");

        // Unfriended, and blocked either way.
        assertThat(inside.status("DELETE", "/v1/friends/" + ana.userId, null)).isLessThan(300);
        findsNothing(inside, "zebraone");
        jdbc.update("INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, NOW(6))", id(outside.userId), id(ana.userId));
        findsNothing(outside, "zebraone");
        jdbc.update("DELETE FROM user_blocks");
        jdbc.update("INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, NOW(6))", id(ana.userId), id(outside.userId));
        findsNothing(outside, "zebraone");
        jdbc.update("DELETE FROM user_blocks");
        finds(outside, "zebraone", "post");
    }

    @Test
    void repliesStayWithThePeopleTheyCameFrom() {
        TestUser ana = user("sr_ana");
        TestUser family = user("sr_family");
        TestUser cousin = user("sr_cousin");
        TestUser work = user("sr_work");
        ana.befriend(family, List.of(1), List.of());
        ana.befriend(cousin, List.of(1), List.of());
        ana.befriend(work, List.of(4), List.of());
        String post = ana.post("walrusday", "everyone", List.of());
        String top = reply(family, post, "ocelotone", null);
        reply(ana, post, "ocelottwo under it", top);
        for (String w : List.of("ocelotone", "ocelottwo")) {
            finds(ana, w, "reply");
            finds(family, w, "reply");
            finds(cousin, w, "reply");
            findsNothing(work, w);
        }
        finds(work, "walrusday", "post");

        // A reply under a post they can't see.
        String hidden = ana.post("walrusnight", "circles", List.of(1));
        reply(family, hidden, "ocelotthree", null);
        findsNothing(work, "ocelotthree");

        // Marked as spam: only its writer.
        jdbc.update("UPDATE post_replies SET spam_at = NOW(6) WHERE id = ?", (Object) id(top));
        finds(family, "ocelotone", "reply");
        findsNothing(ana, "ocelotone");
        findsNothing(cousin, "ocelotone");
        jdbc.update("UPDATE post_replies SET spam_at = NULL WHERE id = ?", (Object) id(top));

        // From someone I blocked, or who blocked me.
        for (TestUser[] pair : new TestUser[][] {{cousin, family}, {family, cousin}}) {
            jdbc.update("INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, NOW(6))", id(pair[0].userId), id(pair[1].userId));
            findsNothing(cousin, "ocelotone");
            jdbc.update("DELETE FROM user_blocks");
        }
    }

    @Test
    void messagesOnlyFromMyChatsAsISeeThem() {
        TestUser ana = user("sm_ana");
        TestUser ben = user("sm_ben");
        TestUser cat = user("sm_cat");
        TestUser late = user("sm_late");
        TestUser friendOutside = user("sm_outside");
        for (TestUser t : List.of(ben, cat, late, friendOutside)) {
            ana.befriend(t, List.of(1), List.of());
        }
        String group = chat(ana, "Giraffeclub", ben, cat);
        String one = say(ana, group, "lemurone");
        say(ben, group, "lemurtwo");
        for (TestUser in : List.of(ana, ben, cat)) {
            finds(in, "lemurone", "message");
            finds(in, "giraffeclub", "chat");
        }
        for (String w : List.of("lemurone", "lemurtwo", "giraffeclub")) {
            findsNothing(friendOutside, w);
        }

        // Added later: from then on only.
        assertThat(ana.status("POST", "/v1/chats/" + group + "/members", Map.of("userIds", List.of(late.userId.toString())))).isLessThan(300);
        findsNothing(late, "lemurone");
        say(ana, group, "lemurthree");
        finds(late, "lemurthree", "message");

        // Deleted for me; still there for others.
        assertThat(cat.status("POST", "/v1/chats/" + group + "/messages/" + one + "/delete-for-me", null)).isLessThan(300);
        findsNothing(cat, "lemurone");
        finds(ben, "lemurone", "message");

        // A blocked sender in the group, either way.
        for (TestUser[] pair : new TestUser[][] {{ben, cat}, {cat, ben}}) {
            jdbc.update("INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, NOW(6))", id(pair[0].userId), id(pair[1].userId));
            findsNothing(cat, "lemurtwo");
            jdbc.update("DELETE FROM user_blocks");
        }

        // Cleared, then left.
        assertThat(ben.status("POST", "/v1/chats/" + group + "/clear", null)).isLessThan(300);
        findsNothing(ben, "lemurone");
        assertThat(cat.status("DELETE", "/v1/chats/" + group + "/members/" + cat.userId, null)).isLessThan(300);
        findsNothing(cat, "lemurthree");
        findsNothing(cat, "giraffeclub");

        // A 1:1 chat I deleted; the other person keeps theirs.
        String pair = chat(ana, null, ben);
        say(ana, pair, "lemurfour");
        assertThat(ana.status("DELETE", "/v1/chats/" + pair, null)).isLessThan(300);
        findsNothing(ana, "lemurfour");
        finds(ben, "lemurfour", "message");
    }

    @Test
    void myOwnThingsAreOnlyMine() {
        TestUser ana = user("so_ana").app("shelf,things,dropped,bookmarks");
        TestUser ben = user("so_ben").app("shelf,things,dropped,bookmarks");
        // Two connections share the searching, as each may search 60 times a minute.
        TestUser cat = user("so_cat").app("shelf,things,dropped,bookmarks");
        ana.befriend(ben, List.of(1), List.of(1));
        ana.befriend(cat, List.of(1), List.of(1));
        ana.call("POST", "/v1/shelf", Map.of("kind", "book", "state", "want", "title", "Badgerbook", "byline", "Badgerauthor"));
        ana.call("POST", "/v1/shelf", Map.of("kind", "film", "state", "want", "title", "Badgerfilm", "onlyMe", true));
        byte[] item = jdbc.queryForObject("SELECT id FROM shelf_items WHERE title = 'Badgerbook'", byte[].class);
        jdbc.update("INSERT INTO shelf_tags (item_id, tag, position) VALUES (?, 'Badgertag', 0)", (Object) item);
        String list = (String) ana.call("POST", "/v1/todos/lists", Map.of("name", "Badgerlist")).getBody().get("listId");
        String todo = (String) ana.call("POST", "/v1/todos", Map.of("title", "Badgertodo", "listId", list)).getBody().get("todoId");
        ana.call("POST", "/v1/todos/" + todo + "/notes", Map.of("body", "Badgertodonote"));
        String contact = (String) ana.call("POST", "/v1/contacts", Map.of("name", "Badgercontact")).getBody().get("contactId");
        ana.call("POST", "/v1/contacts/" + contact + "/notes", Map.of("body", "Badgercontactnote"));
        ana.call("PUT", "/v1/contacts/" + contact, Map.of("name", "Badgercontact", "dates",
                List.of(Map.of("label", "Badgerday", "month", 3, "day", 4))));
        jdbc.update("UPDATE circles SET name = 'Badgercircle' WHERE owner_id = ? AND id = 1", (Object) id(ana.userId));

        // Shelf items their owner's connections may see on the profile are still not in a connection's search (owner 2026-12-31).
        int n = 0;
        for (String[] w : new String[][] {{"badgerbook", "shelf"}, {"badgerauthor", "shelf"}, {"badgerfilm", "shelf"}, {"badgertag", "shelf"},
                {"badgerlist", "list"}, {"badgertodo", "todo"}, {"badgertodonote", "todo"}, {"badgercontact", "contact"},
                {"badgercontactnote", "contact"}, {"badgerday", "contact"}, {"badgercircle", "circle"}}) {
            finds(ana, w[0], w[1]);
            findsNothing(n++ % 2 == 0 ? ben : cat, w[0]);
        }
    }

    @Test
    void peopleImNotConnectedWithCantBeFound() {
        TestUser ana = user("sq_ana");
        TestUser ben = user("sq_ben");
        TestUser mate = user("sq_quokka");
        TestUser cat = user("sq_cat");
        ben.befriend(ana, List.of(1), List.of());
        ben.befriend(mate, List.of(1), List.of());
        ana.befriend(cat);
        // A friend is found by name, @username, never by email.
        finds(ana, "@sq_cat", "person");
        findsNothing(ana, "sq_cat@example.test");
        assertThat(hits(ana, "sq_cat", null).toString()).doesNotContain("example.test");
        // In the same circle of Ben's: on his profile, but not in search. Exactly as someone who doesn't exist.
        Object nobody = search(ana, "sq_nobody", null, null).getBody();
        assertThat(search(ana, "sq_quokka", null, null).getBody()).isEqualTo(nobody);
        assertThat(search(ana, "sq_quokka@example.test", null, null).getBody()).isEqualTo(nobody);
        // Blocked either way, even if the friendship row were still there.
        jdbc.update("INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, NOW(6))", id(cat.userId), id(ana.userId));
        findsNothing(ana, "sq_cat");
        jdbc.update("DELETE FROM user_blocks");
    }

    @Test
    void aRolodexEntryLosesTheirPhotoAndNameOnceWereNotConnected() {
        TestUser ana = user("sl_ana");
        TestUser ben = user("sl_ben");
        ana.befriend(ben);
        ana.call("POST", "/v1/contacts", Map.of("name", "Marmotfriend", "userId", ben.userId.toString()));
        assertThat(hits(ana, "marmotfriend", "rolodex").get(0).get("person")).isNotNull();
        jdbc.update("DELETE FROM friendships WHERE user_a = ? OR user_b = ?", id(ana.userId), id(ana.userId));
        assertThat(hits(ana, "marmotfriend", "rolodex").get(0).get("person")).isNull();
    }

    @Test
    void articlesOnlyFromFeedsIFollow() {
        TestUser ana = user("sf_ana");
        TestUser ben = user("sf_ben");
        byte[] source = Ids.bytes(Ids.newId());
        Timestamp now = Timestamp.from(Instant.now());
        jdbc.update("INSERT INTO reading_sources (id, feed_url, feed_url_hash, title, next_check_at, created_at) VALUES (?, 'https://f.example/x', ?, "
                + "'Wombatweekly', '2100-01-01', ?)", source, Ids.random(32), now);
        jdbc.update("INSERT INTO reading_articles (id, source_id, guid_hash, url, title, summary, published_at, created_at) "
                + "VALUES (?, ?, ?, 'https://f.example/1', 'Wombattitle', 'Wombatsummary', ?, ?)", Ids.bytes(Ids.newId()), source, Ids.random(32), now, now);
        jdbc.update("INSERT INTO reading_follows (user_id, source_id, created_at) VALUES (?, ?, ?)", id(ana.userId), source, now);
        finds(ana, "wombatweekly", "source");
        finds(ana, "wombattitle", "article");
        finds(ana, "wombatsummary", "article");
        for (String w : List.of("wombatweekly", "wombattitle", "wombatsummary")) {
            findsNothing(ben, w);
        }
        jdbc.update("DELETE FROM reading_follows WHERE user_id = ?", (Object) id(ana.userId));
        findsNothing(ana, "wombattitle");
    }

    @Test
    @SuppressWarnings("unchecked")
    void accessLostBetweenPagesAndForgedCursors() {
        TestUser ana = user("sc_ana");
        TestUser ben = user("sc_ben");
        TestUser cat = user("sc_cat");
        ana.befriend(ben);
        for (int i = 0; i < 25; i++) {
            ana.post("tapir " + i, "everyone", List.of());
        }
        Map<String, Object> first = ((List<Map<String, Object>>) search(ben, "tapir", "posts", null).getBody().get("sections")).get(0);
        String next = (String) first.get("next");
        assertThat((List<Object>) first.get("hits")).hasSize(20);
        assertThat(next).isNotNull();
        // Someone else's cursor shows them only what they may see: nothing.
        Map<String, Object> stolen = ((List<Map<String, Object>>) search(cat, "tapir", "posts", next).getBody().get("sections")).get(0);
        assertThat((List<Object>) stolen.get("hits")).isEmpty();
        assertThat(ben.status("DELETE", "/v1/friends/" + ana.userId, null)).isLessThan(300);
        Map<String, Object> second = ((List<Map<String, Object>>) search(ben, "tapir", "posts", next).getBody().get("sections")).get(0);
        assertThat((List<Object>) second.get("hits")).isEmpty();
        for (String forged : List.of("x", "t:1", "n:-5", "n:999999999999", "t:1:' OR 1=1", "t:99999999999999999999:00")) {
            assertThat(search(ben, "tapir", "posts", forged).getStatusCode().value()).as(forged).isEqualTo(400);
        }
    }

    @Test
    void onlySignedInOnAnActiveDevice() {
        assertThat(call("POST", "/v1/search", Map.of("q", "hello"), null).getStatusCode().value()).isEqualTo(401);
        TestUser ana = user("sd_ana");
        jdbc.update("UPDATE devices SET revoked_at = NOW(6) WHERE id = ?", (Object) id(ana.deviceId));
        assertThat(search(ana, "hello", null, null).getStatusCode().value()).isEqualTo(401);
    }

    /** One rule, two ways: whatever search returns, the ordinary endpoints also give that person. */
    @Test
    void everythingFoundCanBeOpened() {
        Random random = new Random(143);
        List<TestUser> all = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            all.add(user("sx_" + i));
        }
        for (int i = 0; i < all.size(); i++) {
            for (int j = i + 1; j < all.size(); j++) {
                if (random.nextInt(4) > 0) {
                    all.get(i).befriend(all.get(j), circles(random), circles(random));
                }
            }
        }
        List<String> posts = new ArrayList<>();
        for (TestUser u : all) {
            posts.add(u.post("civet all", "everyone", List.of()));
            posts.add(u.post("civet one", "circles", List.of(1)));
            posts.add(u.post("civet two", "circles", List.of(1, 2)));
            posts.add(u.post("civet me", "onlyMe", List.of()));
        }
        List<String> replies = new ArrayList<>();
        for (int n = 0; n < 60; n++) {
            TestUser u = all.get(random.nextInt(all.size()));
            String post = posts.get(random.nextInt(posts.size()));
            if (u.status("GET", "/v1/posts/" + post, null) == 200) {
                replies.add(reply(u, post, "civet reply " + n, null));
            }
        }
        for (int i = 0; i < 4; i++) {
            TestUser a = all.get(random.nextInt(all.size()));
            TestUser b = all.get(random.nextInt(all.size()));
            Map<String, Object> made = a == b ? null
                    : a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody();
            if (made != null && made.get("chatId") != null) {
                say(a, (String) made.get("chatId"), "civet message " + i);
            }
        }
        int found = 0;
        for (TestUser u : all) {
            Set<Object> seen = new HashSet<>();
            for (Map<String, Object> h : pages(u, "civet", "posts")) {
                assertThat(seen.add(h.get("id"))).as("no repeats").isTrue();
                found++;
                if (h.get("type").equals("post")) {
                    assertThat(u.status("GET", "/v1/posts/" + h.get("id"), null)).isEqualTo(200);
                } else {
                    assertThat(u.get("/v1/posts/" + h.get("parentId") + "/replies?limit=200")).extracting(r -> r.get("replyId")).contains(h.get("id"));
                }
            }
            // And nothing they may see is missing.
            for (String p : posts) {
                boolean opens = u.status("GET", "/v1/posts/" + p, null) == 200;
                assertThat(seen.contains(p)).as(u.username + " " + p).isEqualTo(opens);
                if (opens) {
                    for (Map<String, Object> r : u.get("/v1/posts/" + p + "/replies?limit=200")) {
                        assertThat(seen).contains(r.get("replyId"));
                    }
                }
            }
            for (Map<String, Object> h : pages(u, "civet", "messages")) {
                found++;
                assertThat(u.get("/v1/chats/" + h.get("parentId") + "/messages")).extracting(m -> m.get("messageId")).contains(h.get("id"));
            }
        }
        assertThat(found).isGreaterThan(60);
        assertThat(replies).isNotEmpty();
    }

    private static List<Integer> circles(Random random) {
        List<Integer> out = new ArrayList<>();
        for (int c = 1; c <= 3; c++) {
            if (random.nextBoolean()) {
                out.add(c);
            }
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> pages(TestUser u, String q, String tab) {
        List<Map<String, Object>> out = new ArrayList<>();
        String cursor = null;
        do {
            Map<String, Object> s = ((List<Map<String, Object>>) search(u, q, tab, cursor).getBody().get("sections")).get(0);
            assertThat(s.get("failed")).isEqualTo(false);
            out.addAll((List<Map<String, Object>>) s.get("hits"));
            cursor = (String) s.get("next");
        } while (cursor != null);
        return out;
    }
}

package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.web.Ids;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.JdbcTemplate;

/** Search finds the right things in the right order (who may see them: SearchAccessIT). */
@ExtendWith(OutputCaptureExtension.class)
class SearchIT extends IntegrationTest {

    @Autowired
    private JdbcTemplate jdbc;

    @SuppressWarnings("unchecked")
    private static Map<String, Object> section(TestUser u, String q, String tab, String filter, String cursor) {
        Map<String, Object> body = new HashMap<>(Map.of("q", q, "tab", tab));
        if (filter != null) {
            body.put("filter", filter);
        }
        if (cursor != null) {
            body.put("cursor", cursor);
        }
        var r = u.call("POST", "/v1/search", body);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        Map<String, Object> s = ((List<Map<String, Object>>) r.getBody().get("sections")).get(0);
        assertThat(s.get("failed")).isEqualTo(false);
        return s;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> hits(Map<String, Object> section) {
        return (List<Map<String, Object>>) section.get("hits");
    }

    private static List<Object> texts(TestUser u, String q) {
        return hits(section(u, q, "posts", null, null)).stream().map(h -> h.get("text")).toList();
    }

    @Test
    void matchesEveryWordInAnyOrderAndLanguage() {
        TestUser a = user("se_words");
        a.post("Lunch at the Café Zürich today", "onlyMe", List.of());
        a.post("آج موسم بہت اچھا ہے", "onlyMe", List.of());
        a.post("ذهبنا إلى البحر", "onlyMe", List.of());
        a.post("今天我们去了海边", "onlyMe", List.of());
        a.post("party 🎉 time", "onlyMe", List.of());
        a.post("sale 100% off_now it's \\ \"quoted\"!", "onlyMe", List.of());
        a.post("rain 🌧 again", "onlyMe", List.of());
        assertThat(texts(a, "zurich cafe")).containsExactly("Lunch at the Café Zürich today");
        assertThat(texts(a, "LUNCH")).hasSize(1);
        assertThat(texts(a, "unch at")).hasSize(1);
        assertThat(texts(a, "lunch dinner")).isEmpty();
        assertThat(texts(a, "موسم")).hasSize(1);
        assertThat(texts(a, "البحر")).hasSize(1);
        assertThat(texts(a, "海边")).hasSize(1);
        assertThat(texts(a, "party 🎉")).hasSize(1);
        assertThat(texts(a, "party 🌧")).isEmpty();
        for (String literal : List.of("0%", "f_n", "it's", " \\ off", "\"quoted\"", "ed\"!")) {
            assertThat(texts(a, literal)).as(literal).hasSize(1);
        }
        assertThat(texts(a, "%%")).isEmpty();
        assertThat(texts(a, "__")).isEmpty();
    }

    @Test
    void refusesWhatIsntAQuery() {
        TestUser a = user("se_bad");
        for (String q : List.of("", " ", "a", "x".repeat(101), "a b c d e f g h i")) {
            assertThat(a.status("POST", "/v1/search", Map.of("q", q))).as(q).isEqualTo(400);
        }
        assertThat(a.status("POST", "/v1/search", Map.of("q", "ok", "tab", "users"))).isEqualTo(400);
        assertThat(a.status("POST", "/v1/search", Map.of("q", "ok", "cursor", "n:3"))).isEqualTo(400);
        // The address with the words in it doesn't exist.
        assertThat(a.status("GET", "/v1/search?q=hello", null)).isEqualTo(405);
    }

    @Test
    void pagesHaveNoGapsOrRepeatsEvenAtTheSameMoment() {
        TestUser a = user("se_pages");
        for (int i = 0; i < 47; i++) {
            jdbc.update("INSERT INTO posts (id, author_id, body, audience, created_at) VALUES (?, ?, ?, 'only_me', '2026-01-01 10:00:00.123456')",
                    Ids.bytes(Ids.newId()), Ids.bytes(a.userId), "heron " + i);
        }
        Map<String, Object> page = section(a, "heron", "posts", null, null);
        assertThat(page.get("count")).isEqualTo(47);
        assertThat(page.get("countMore")).isEqualTo(false);
        assertThat(page.get("filters")).isEqualTo(List.of("posts"));
        List<Object> ids = new ArrayList<>(hits(page).stream().map(h -> h.get("id")).toList());
        while (page.get("next") != null) {
            page = section(a, "heron", "posts", null, (String) page.get("next"));
            assertThat(page.get("count")).isNull();
            ids.addAll(hits(page).stream().map(h -> h.get("id")).toList());
        }
        assertThat(ids).hasSize(47).doesNotHaveDuplicates();
    }

    @Test
    void namesComeFirstAndPagingGoesOnToTheRest() {
        TestUser a = user("se_names");
        for (int i = 10; i < 32; i++) {
            a.call("POST", "/v1/todos/lists", Map.of("name", "egret list " + i));
        }
        for (int i = 0; i < 5; i++) {
            a.call("POST", "/v1/todos", Map.of("title", "egret todo " + i));
        }
        List<Object> titles = new ArrayList<>();
        String cursor = null;
        do {
            Map<String, Object> s = section(a, "egret", "todos", null, cursor);
            titles.addAll(hits(s).stream().map(h -> h.get("title")).toList());
            cursor = (String) s.get("next");
        } while (cursor != null);
        assertThat(titles).hasSize(27).doesNotHaveDuplicates().startsWith("egret list 10", "egret list 11").endsWith("egret todo 1", "egret todo 0");
    }

    @Test
    void chipsNarrowATab() {
        TestUser a = user("se_chips").app("shelf,things,dropped,bookmarks");
        a.call("POST", "/v1/shelf", Map.of("kind", "book", "state", "want", "title", "Dune"));
        a.call("POST", "/v1/shelf", Map.of("kind", "film", "state", "want", "title", "Dune, the film"));
        Map<String, Object> both = section(a, "dune", "shelf", null, null);
        assertThat(both.get("count")).isEqualTo(2);
        assertThat(both.get("filters")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.LIST).containsExactlyInAnyOrder("book", "film");
        Map<String, Object> books = section(a, "dune", "shelf", "book", null);
        assertThat(hits(books)).singleElement().satisfies(h -> assertThat(h.get("kind")).isEqualTo("book"));
        assertThat(books.get("count")).isEqualTo(1);
        // The other chips stay.
        assertThat(books.get("filters")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.LIST).hasSize(2);

        String post = a.post("dune night", "onlyMe", List.of());
        a.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "dune again"));
        assertThat(section(a, "dune", "posts", null, null).get("count")).isEqualTo(2);
        assertThat(hits(section(a, "dune", "posts", "replies", null))).singleElement().satisfies(h -> {
            assertThat(h.get("type")).isEqualTo("reply");
            assertThat(h.get("parentId")).isEqualTo(post);
        });
    }

    @Test
    void longWordsAreCutAroundTheMatchAndNotesAreShown() {
        TestUser a = user("se_cut");
        a.post("word ".repeat(150) + "kingfisher " + "tail ".repeat(100), "onlyMe", List.of());
        String text = (String) texts(a, "kingfisher").get(0);
        assertThat(text).contains("kingfisher").startsWith("…").endsWith("…").hasSizeLessThan(170);
        String todo = (String) a.call("POST", "/v1/todos", Map.of("title", "Buy bread")).getBody().get("todoId");
        a.call("POST", "/v1/todos/" + todo + "/notes", Map.of("body", "near the kingfisher pub"));
        a.call("POST", "/v1/todos/" + todo + "/notes", Map.of("body", "something else"));
        assertThat(hits(section(a, "kingfisher bread", "todos", null, null))).singleElement().satisfies(h -> {
            assertThat(h.get("title")).isEqualTo("Buy bread");
            assertThat(h.get("text")).isEqualTo("near the kingfisher pub");
            assertThat(h.get("done")).isEqualTo(false);
        });
    }

    @Test
    void sixtyAMinute() {
        TestUser a = user("se_limit");
        for (int i = 0; i < 60; i++) {
            assertThat(a.status("POST", "/v1/search", Map.of("q", "hello", "tab", "people"))).isEqualTo(200);
        }
        assertThat(a.status("POST", "/v1/search", Map.of("q", "hello", "tab", "people"))).isEqualTo(429);
    }

    @Test
    void theWordsAreNeverLogged(CapturedOutput output) {
        TestUser a = user("se_log");
        a.post("a distinctive flamingo", "onlyMe", List.of());
        assertThat(texts(a, "distinctive flamingo")).hasSize(1);
        a.status("POST", "/v1/search", Map.of("q", "flamingo", "cursor", "flamingo"));
        a.status("POST", "/v1/search", Map.of("q", "flamingo ".repeat(100)));
        assertThat(output.getAll()).doesNotContainIgnoringCase("flamingo");
    }
}

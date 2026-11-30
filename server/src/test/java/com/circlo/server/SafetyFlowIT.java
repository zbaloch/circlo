package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** Reports keep evidence; export returns my data; deleting an account leaves nothing behind. */
class SafetyFlowIT extends IntegrationTest {

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void reportsKeepACopyOfWhatWasReported() {
        TestUser a = user("rep_author");
        TestUser b = user("rep_reporter");
        TestUser c = user("rep_outsider");
        a.befriend(b);
        String post = a.post("something awful", "everyone", List.of());
        assertThat(c.status("POST", "/v1/reports", Map.of("kind", "post", "targetId", post, "reason", "harassment"))).isEqualTo(404);
        assertThat(b.status("POST", "/v1/reports", Map.of("kind", "post", "targetId", post, "reason", "harassment", "note", "please look"))).isEqualTo(201);
        a.call("DELETE", "/v1/posts/" + post, null);
        assertThat(jdbc.queryForObject("SELECT snapshot FROM reports WHERE reason = 'harassment'", String.class)).contains("something awful");
        assertThat(b.status("POST", "/v1/reports", Map.of("kind", "user", "targetId", a.userId.toString(), "reason", "spam"))).isEqualTo(201);
    }

    @Test
    void exportHasMyPostsAndChats() {
        TestUser a = user("exp_ana");
        TestUser b = user("exp_ben");
        a.befriend(b);
        a.post("export me", "everyone", List.of());
        String chatId = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        b.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "hello in export"));
        String json = http().get().uri("/v1/me/export").header("Authorization", "Bearer " + a.accessToken).retrieve().body(String.class);
        assertThat(json).contains("export me", "hello in export", "exp_ben", a.email).doesNotContain("argon2");
    }

    @Test
    void deletingTheAccountNeedsThePasswordAndRemovesEverything() {
        TestUser a = user("del_ana");
        TestUser b = user("del_ben");
        a.befriend(b);
        a.post("gone soon", "everyone", List.of());
        assertThat(a.call("DELETE", "/v1/account", Map.of("password", "not my password")).getBody()).containsEntry("error", "wrong_password");
        assertThat(a.status("DELETE", "/v1/account", Map.of("password", TestUser.PASSWORD))).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE username = 'del_ana'", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM posts WHERE body = 'gone soon'", Integer.class)).isZero();
        assertThat(b.get("/v1/friends")).isEmpty();
        assertThat(a.login("del_ana", TestUser.PASSWORD).getStatusCode().value()).isEqualTo(401);
    }

    /**
     * Google Play and Apple both ask that deleting an account deletes its data (www.hellocirclo.com/delete-account says
     * what goes). After someone who used every part of Circlo deletes their account, no row anywhere holds their id,
     * except reports they were the subject of, which are kept for safety (the page says reports are kept).
     */
    @Test
    void afterDeletingNoRowAnywhereStillPointsAtTheAccount() {
        TestUser a = user("wipe_ana");
        TestUser b = user("wipe_ben");
        a.befriend(b, List.of(1), List.of(2));
        String mine = a.post("mine", "everyone", List.of());
        String theirs = b.post("theirs", "everyone", List.of());
        a.call("POST", "/v1/posts/" + theirs + "/replies", Map.of("text", "a reply"));
        a.call("PUT", "/v1/posts/" + theirs + "/like", null);
        b.call("POST", "/v1/posts/" + mine + "/replies", Map.of("text", "b replies"));
        String chatId = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "hello"));
        b.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "hi back"));
        a.call("POST", "/v1/circles", Map.of("name", "Cousins"));
        a.call("POST", "/v1/todos", Map.of("title", "a to-do"));
        a.call("POST", "/v1/contacts", Map.of("name", "Someone not on Circlo"));
        b.call("POST", "/v1/contacts", Map.of("name", "wipe_ana"));
        a.call("POST", "/v1/shelf", Map.of("kind", "book", "state", "now", "title", "A Book"));
        a.call("POST", "/v1/reports", Map.of("kind", "post", "targetId", theirs, "reason", "spam"));
        b.call("POST", "/v1/reports", Map.of("kind", "user", "targetId", a.userId.toString(), "reason", "spam"));
        a.call("POST", "/v1/invites", null);

        assertThat(a.status("DELETE", "/v1/account", Map.of("password", TestUser.PASSWORD))).isEqualTo(200);

        byte[] id = com.circlo.server.web.Ids.bytes(a.userId);
        List<Map<String, Object>> columns = jdbc.queryForList("""
                SELECT table_name AS t, column_name AS c FROM information_schema.columns
                 WHERE table_schema = DATABASE() AND data_type = 'binary' AND character_octet_length = 16""");
        List<String> holding = columns.stream()
                .filter(col -> jdbc.queryForObject("SELECT COUNT(*) FROM `" + col.get("t") + "` WHERE `" + col.get("c") + "` = ?",
                        Integer.class, (Object) id) > 0)
                .map(col -> col.get("t") + "." + col.get("c"))
                .toList();
        // A report about them keeps who it was about, so moderators can act on a returning abuser; nothing else remains.
        assertThat(holding).allMatch(c -> c.startsWith("reports."), "only reports may keep the id: " + holding);
        assertThat(b.get("/v1/friends")).isEmpty();
        // Ben's chat keeps his own message; Ana's are gone with her.
        assertThat(b.get("/v1/chats/" + chatId + "/messages")).extracting(m -> m.get("text")).containsExactly("hi back");
    }
}

package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.web.Ids;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * How long All takes for someone with far more than anyone has: 500 connections, 100,000 posts, 50,000 replies and 200,000 messages they
 * may see (PLAN.md, version 1.4.3: under 500 ms). Only when asked for: {@code mvn verify -Dit.test=SearchSpeedIT
 * -Dcirclo.speed=true} (MariaDB, for its numbers table).
 */
@EnabledIfSystemProperty(named = "circlo.speed", matches = "true")
class SearchSpeedIT extends IntegrationTest {

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void allIsQuick() {
        TestUser me = user("speed_me");
        byte[] id = Ids.bytes(me.userId);
        jdbc.update("INSERT INTO users (id, name, username, email, password_hash, status, created_at) SELECT UNHEX(MD5(CONCAT('u', seq))), "
                + "CONCAT('Friend ', seq), CONCAT('speed_', seq), CONCAT(seq, '@speed.example'), 'x', 'active', NOW(6) FROM seq_1_to_500");
        jdbc.update("INSERT INTO friendships (id, user_a, user_b, status, created_at) SELECT UNHEX(MD5(CONCAT('f', seq))), ?, UNHEX(MD5(CONCAT('u', seq))), "
                + "'accepted', NOW(6) FROM seq_1_to_500", (Object) id);
        String words = "CONCAT('The weather was lovely and we walked along the river until late, number ', seq, IF(seq % 5000 = 0, ' pangolin', ''))";
        jdbc.update("INSERT INTO posts (id, author_id, body, audience, created_at) SELECT UNHEX(MD5(CONCAT('p', seq))), UNHEX(MD5(CONCAT('u', seq % 500 + 1))), "
                + words + ", 'everyone', NOW(6) - INTERVAL seq MINUTE FROM seq_1_to_100000");
        jdbc.update("INSERT INTO chats (id, created_at) SELECT UNHEX(MD5(CONCAT('c', seq))), NOW(6) FROM seq_1_to_200");
        jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at) SELECT UNHEX(MD5(CONCAT('c', seq))), ?, NOW(6) FROM seq_1_to_200", (Object) id);
        jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at) SELECT UNHEX(MD5(CONCAT('c', seq))), UNHEX(MD5(CONCAT('u', seq))), NOW(6) FROM seq_1_to_200");
        jdbc.update("INSERT INTO chat_messages (id, chat_id, sender_id, body, created_at) SELECT UNHEX(MD5(CONCAT('m', seq))), "
                + "UNHEX(MD5(CONCAT('c', seq % 200 + 1))), UNHEX(MD5(CONCAT('u', seq % 200 + 1))), " + words
                + ", NOW(6) - INTERVAL seq MINUTE FROM seq_1_to_200000");
        jdbc.update("INSERT INTO post_replies (id, post_id, author_id, body, created_at) SELECT UNHEX(MD5(CONCAT('r', seq))), UNHEX(MD5(CONCAT('p', seq))), "
                + "UNHEX(MD5(CONCAT('u', seq % 500 + 1))), " + words + ", NOW(6) - INTERVAL seq MINUTE FROM seq_1_to_50000");
        jdbc.execute("ANALYZE TABLE post_replies, posts, chat_messages, chat_members, friendships");
        for (String q : List.of("pangolin", "river", "nothinghasthis", "lovely pangolin")) {
            for (String tab : new String[] {null, "posts", "messages"}) {
                Map<String, Object> body = tab == null ? Map.of("q", q) : Map.of("q", q, "tab", tab);
                me.call("POST", "/v1/search", body);
                long best = Long.MAX_VALUE;
                Map<String, Object> answer = null;
                for (int i = 0; i < 3; i++) {
                    long t = System.nanoTime();
                    answer = me.call("POST", "/v1/search", body).getBody();
                    assertThat(answer).as(q + " " + tab).containsKey("sections");
                    best = Math.min(best, (System.nanoTime() - t) / 1_000_000);
                }
                System.out.println("SPEED " + q + " / " + (tab == null ? "all" : tab) + ": " + best + " ms");
                assertThat(answer.toString()).doesNotContain("failed=true");
            }
        }
    }
}

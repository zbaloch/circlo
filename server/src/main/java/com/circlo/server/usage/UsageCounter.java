package com.circlo.server.usage;

import com.circlo.server.web.Ids;
import jakarta.annotation.PreDestroy;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Counts what people do in Circlo, anonymously, in NeatStats (owner request 2026-11-29): each counted action
 * ({@link UsageActions}) becomes a "view" of a path like {@code /ios/posts/created}, with the time it happened and a fixed
 * user agent naming the platform ({@link #USER_AGENTS}), and nothing else: no account, device or post ids, no IP, real
 * user agent or content. NeatStats can't tell people apart.
 *
 * <p>Counts wait in memory (at most {@link #MAX_QUEUED}, with the device id only so the platform can be looked up) and
 * go out once a minute in batches of up to 1,000. If NeatStats can't be reached they're dropped: nothing is retried,
 * written to disk or logged, and the app never waits for it.
 */
@Component
public class UsageCounter {

    private static final Logger log = LoggerFactory.getLogger(UsageCounter.class);
    static final int MAX_QUEUED = 10_000;
    static final int BATCH = 1_000;

    record Count(String action, UUID device, long time) {}

    private final UsageProperties props;
    private final Function<Collection<UUID>, Map<UUID, String>> kinds;
    private final ConcurrentLinkedQueue<Count> queue = new ConcurrentLinkedQueue<>();
    private final AtomicInteger size = new AtomicInteger();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    @Autowired
    public UsageCounter(UsageProperties props, JdbcTemplate jdbc) {
        this(props, ids -> kindsOf(jdbc, ids));
    }

    UsageCounter(UsageProperties props, Function<Collection<UUID>, Map<UUID, String>> kinds) {
        this.props = props;
        this.kinds = kinds;
    }

    public boolean enabled() {
        return props.configured();
    }

    /** One count of `action`; `device` is the signed-in device (for its platform), or null when signed out. */
    public void record(String action, UUID device) {
        if (!enabled()) {
            return;
        }
        if (size.incrementAndGet() > MAX_QUEUED) {
            size.decrementAndGet();
            return;
        }
        queue.add(new Count(action, device, Instant.now().getEpochSecond()));
    }

    int queued() {
        return size.get();
    }

    /**
     * Fixed user agents, one per kind of app, so NeatStats' Platforms chart shows iOS, Android and the web app. Made
     * up by us and the same for everyone: no versions, models or real browser details (owner decision 2026-11-29).
     * NeatStats doesn't document its parser; adjust these if a platform shows up as unknown there.
     */
    static final Map<String, String> USER_AGENTS = Map.of(
            "ios", "Mozilla/5.0 (iPhone; CPU iPhone OS like Mac OS X) Circlo iOS app",
            "android", "Mozilla/5.0 (Linux; Android) Circlo Android app",
            "web", "Mozilla/5.0 (Web) Circlo web app");

    /**
     * NeatStats' path for a count: the platform first for signed-in actions ("unknown" if the app never said which
     * kind it is), none for account actions, which happen signed out or as the device goes away.
     */
    static String path(String action, UUID device, Map<UUID, String> kinds) {
        if (device == null || action.startsWith("account/")) {
            return "/" + action;
        }
        String kind = kinds.get(device);
        return "/" + (kind == null ? "unknown" : kind) + "/" + action;
    }

    /** The fixed user agent for a count's platform, or null: signed out, account actions, or an app that never said. */
    static String userAgent(String action, UUID device, Map<UUID, String> kinds) {
        if (device == null || action.startsWith("account/")) {
            return null;
        }
        String kind = kinds.get(device);
        return kind == null ? null : USER_AGENTS.get(kind);
    }

    @Scheduled(fixedDelay = 60_000, initialDelay = 60_000)
    @PreDestroy
    public synchronized void flush() {
        while (!queue.isEmpty()) {
            List<Count> batch = new ArrayList<>(BATCH);
            Count c;
            while (batch.size() < BATCH && (c = queue.poll()) != null) {
                size.decrementAndGet();
                batch.add(c);
            }
            String failure = send(batch);
            if (failure != null) {
                // Don't hammer it: drop the rest until the next minute too, with one line in the log.
                int dropped = batch.size();
                while (queue.poll() != null) {
                    size.decrementAndGet();
                    dropped++;
                }
                log.warn("Usage counts: {}; {} counts dropped", failure, dropped);
            }
        }
    }

    /** Sends one batch; returns why it failed, or null. */
    private String send(List<Count> batch) {
        LinkedHashSet<UUID> devices = new LinkedHashSet<>();
        batch.forEach(c -> {
            if (c.device() != null) {
                devices.add(c.device());
            }
        });
        StringBuilder json = new StringBuilder("{\"views\":[");
        try {
            Map<UUID, String> known = devices.isEmpty() ? Map.of() : kinds.apply(devices);
            for (int i = 0; i < batch.size(); i++) {
                Count c = batch.get(i);
                // Only UsageActions' fixed names and USER_AGENTS: nothing to escape.
                json.append(i == 0 ? "" : ",").append("{\"path\":\"").append(path(c.action(), c.device(), known))
                        .append("\",\"time\":").append(c.time());
                String ua = userAgent(c.action(), c.device(), known);
                if (ua != null) {
                    json.append(",\"user_agent\":\"").append(ua).append('"');
                }
                json.append('}');
            }
            json.append("]}");
            String site = URLEncoder.encode(props.neatstatsSite(), StandardCharsets.UTF_8);
            HttpResponse<Void> res = http.send(HttpRequest.newBuilder(URI.create(props.neatstatsUrl() + "/api/v1/sites/" + site + "/views"))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", "Bearer " + props.neatstatsKey())
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.toString())).build(), HttpResponse.BodyHandlers.discarding());
            return res.statusCode() / 100 == 2 ? null
                    : "NeatStats answered HTTP " + res.statusCode() + " (check CIRCLO_NEATSTATS_KEY and CIRCLO_NEATSTATS_SITE)";
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "interrupted";
        } catch (Exception e) {
            // NeatStats unreachable, or (at shutdown) the database already closed.
            return "couldn't send (" + e.getClass().getSimpleName() + ")";
        }
    }

    private static Map<UUID, String> kindsOf(JdbcTemplate jdbc, Collection<UUID> devices) {
        Map<UUID, String> out = new HashMap<>();
        String marks = String.join(",", java.util.Collections.nCopies(devices.size(), "?"));
        jdbc.query("SELECT id, kind FROM devices WHERE kind IS NOT NULL AND id IN (" + marks + ")",
                rs -> {
                    out.put(Ids.uuid(rs.getBytes(1)), rs.getString(2));
                },
                devices.stream().map(Ids::bytes).toArray());
        return out;
    }
}

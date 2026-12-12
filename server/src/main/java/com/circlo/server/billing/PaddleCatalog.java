package com.circlo.server.billing;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Makes sure Paddle has Circlo's products and prices ({@link Plans}) whenever the server starts (owner 2026-12-12:
 * "production should create the products when I deploy the app"): the sandbox when a local server starts with a sandbox
 * key, production on its first deploy. Each product and price carries {@code custom_data.circlo}, its key, which is how
 * it's found again. What exists is left alone and what's missing is made; nothing is ever deleted. A price whose amount,
 * period or trial no longer matches the list is archived and a new one made, so current subscribers keep what they pay
 * and new ones get the new price. Products and prices without a Circlo key are never touched.
 */
@Component
public class PaddleCatalog implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(PaddleCatalog.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Duration TIMEOUT = Duration.ofSeconds(15);

    private final PaddleProperties props;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build();
    private volatile Map<String, String> priceIds = Map.of();

    public PaddleCatalog(PaddleProperties props) {
        this.props = props;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (props.apiKey().isEmpty()) {
            return;
        }
        Thread.ofVirtual().name("paddle-catalog").start(() -> {
            try {
                sync();
            } catch (RuntimeException e) {
                log.warn("Paddle catalogue not checked: {}", e.getClass().getSimpleName());
            }
        });
    }

    /** Paddle's id for a price, by its key ("plus.yearly.trial"), once the catalogue has been checked; else null. */
    public String priceId(String key) {
        return priceIds.get(key);
    }

    /** Checks and completes the catalogue; returns every price's id by its key (empty when Paddle can't be used). */
    public Map<String, String> sync() {
        if (!props.usable()) {
            if (!props.apiKey().isEmpty()) {
                log.warn("Paddle key not used: it isn't for the {} environment", props.environment());
            }
            return Map.of();
        }
        try {
            Map<String, String> productIds = new LinkedHashMap<>();
            Map<String, JsonNode> haveProducts = byKey(list("/products?status=active&per_page=200"));
            int made = 0;
            for (Plans.Product p : Plans.PRODUCTS) {
                JsonNode had = haveProducts.get(p.key());
                if (had == null) {
                    ObjectNode body = JSON.createObjectNode().put("name", p.name()).put("description", p.description()).put("tax_category", "standard");
                    body.putObject("custom_data").put("circlo", p.key());
                    productIds.put(p.key(), send("POST", "/products", body).path("data").path("id").asString());
                    made++;
                } else {
                    productIds.put(p.key(), had.path("id").asString());
                    if (!p.name().equals(had.path("name").asString(null)) || !p.description().equals(had.path("description").asString(null))) {
                        send("PATCH", "/products/" + had.path("id").asString(),
                                JSON.createObjectNode().put("name", p.name()).put("description", p.description()));
                    }
                }
            }
            Map<String, List<JsonNode>> havePrices = new LinkedHashMap<>();
            for (JsonNode price : list("/prices?status=active&per_page=200&product_id=" + String.join(",", productIds.values()))) {
                String key = price.path("custom_data").path("circlo").asString(null);
                if (key != null) {
                    havePrices.computeIfAbsent(key, k -> new ArrayList<>()).add(price);
                }
            }
            Map<String, String> ids = new LinkedHashMap<>();
            int archived = 0;
            for (Plans.Price p : Plans.PRICES) {
                List<JsonNode> had = havePrices.getOrDefault(p.key(), List.of());
                JsonNode same = had.stream().filter(h -> matches(h, p, productIds.get(p.product()))).findFirst().orElse(null);
                if (same != null) {
                    ids.put(p.key(), same.path("id").asString());
                    continue;
                }
                ids.put(p.key(), send("POST", "/prices", priceBody(p, productIds.get(p.product()))).path("data").path("id").asString());
                made++;
                for (JsonNode old : had) {
                    send("PATCH", "/prices/" + old.path("id").asString(), JSON.createObjectNode().put("status", "archived"));
                    archived++;
                }
            }
            priceIds = Map.copyOf(ids);
            log.info("Paddle catalogue checked ({}): {} made, {} archived", props.environment(), made, archived);
            return priceIds;
        } catch (Failed e) {
            log.warn("Paddle catalogue not checked: {}", e.getMessage());
            return Map.of();
        }
    }

    /** Whether Paddle's price is this one of the list: the same product, amount in dollars, period and trial. */
    static boolean matches(JsonNode had, Plans.Price p, String productId) {
        JsonNode trial = had.path("trial_period");
        boolean hasTrial = trial.isObject() && trial.path("frequency").asInt(0) > 0;
        return Objects.equals(productId, had.path("product_id").asString(null))
                && String.valueOf(p.cents()).equals(had.path("unit_price").path("amount").asString(null))
                && "USD".equals(had.path("unit_price").path("currency_code").asString(null))
                && p.interval().equals(had.path("billing_cycle").path("interval").asString(null))
                && had.path("billing_cycle").path("frequency").asInt(0) == 1
                && hasTrial == p.trial()
                && (!hasTrial || ("month".equals(trial.path("interval").asString(null)) && trial.path("frequency").asInt(0) == 1));
    }

    static ObjectNode priceBody(Plans.Price p, String productId) {
        ObjectNode body = JSON.createObjectNode().put("product_id", productId).put("name", p.name())
                .put("description", "Circlo " + p.name() + " (" + p.key() + ")").put("tax_mode", "account_setting");
        body.putObject("unit_price").put("amount", String.valueOf(p.cents())).put("currency_code", "USD");
        body.putObject("billing_cycle").put("interval", p.interval()).put("frequency", 1);
        if (p.trial()) {
            body.putObject("trial_period").put("interval", "month").put("frequency", 1);
        }
        body.putObject("custom_data").put("circlo", p.key());
        return body;
    }

    private static Map<String, JsonNode> byKey(List<JsonNode> items) {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (JsonNode item : items) {
            String key = item.path("custom_data").path("circlo").asString(null);
            if (key != null) {
                out.putIfAbsent(key, item);
            }
        }
        return out;
    }

    /** Every item of a list, following Paddle's pages (only to Paddle's own address). */
    private List<JsonNode> list(String first) throws Failed {
        List<JsonNode> out = new ArrayList<>();
        String url = props.apiUrl() + first;
        for (int page = 0; page < 50 && url != null; page++) {
            JsonNode r = send("GET", url, null);
            r.path("data").forEach(out::add);
            JsonNode pagination = r.path("meta").path("pagination");
            String next = pagination.path("next").asString(null);
            url = pagination.path("has_more").asBoolean(false) && next != null && next.startsWith(props.apiUrl() + "/") ? next : null;
        }
        return out;
    }

    private JsonNode send(String method, String pathOrUrl, JsonNode body) throws Failed {
        String url = pathOrUrl.startsWith("http") ? pathOrUrl : props.apiUrl() + pathOrUrl;
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(TIMEOUT)
                .header("Authorization", "Bearer " + props.apiKey()).header("Paddle-Version", "1").header("Accept", "application/json");
        if (body == null) {
            b.method(method, HttpRequest.BodyPublishers.noBody());
        } else {
            b.header("Content-Type", "application/json").method(method, HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(body)));
        }
        try {
            HttpResponse<InputStream> res = http.send(b.build(), HttpResponse.BodyHandlers.ofInputStream());
            try (InputStream in = res.body()) {
                byte[] bytes = in.readNBytes(4 * 1024 * 1024);
                if (res.statusCode() / 100 != 2) {
                    // Paddle's error code only (never the request or anything about anyone).
                    String code = bytes.length == 0 ? "" : JSON.readTree(bytes).path("error").path("code").asString("");
                    throw new Failed(method + " " + URI.create(url).getPath() + " answered " + res.statusCode() + (code.isEmpty() ? "" : " " + code));
                }
                return JSON.readTree(bytes);
            }
        } catch (IOException | JacksonException | IllegalArgumentException e) {
            throw new Failed(method + " " + URI.create(url).getPath() + " failed: " + e.getClass().getSimpleName());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Failed("interrupted");
        }
    }

    /** Paddle couldn't be asked, or refused. */
    static final class Failed extends Exception {
        Failed(String message) {
            super(message, null, false, false);
        }
    }
}

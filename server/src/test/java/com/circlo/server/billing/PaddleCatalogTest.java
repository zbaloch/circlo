package com.circlo.server.billing;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Paddle's products and prices are made by the server from {@link Plans} (owner 2026-12-12: "production should create
 * the products when I deploy the app"), found again by their {@code custom_data.circlo} key. Paddle is a local fake
 * here that keeps what it's sent.
 */
class PaddleCatalogTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private HttpServer paddle;
    private final List<ObjectNode> products = new CopyOnWriteArrayList<>();
    private final List<ObjectNode> prices = new CopyOnWriteArrayList<>();
    private final List<String> calls = new CopyOnWriteArrayList<>();
    private final List<String> auth = new CopyOnWriteArrayList<>();
    private int pageSize = 200;

    @BeforeEach
    void start() throws Exception {
        paddle = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        paddle.createContext("/", ex -> {
            String method = ex.getRequestMethod();
            String path = ex.getRequestURI().getPath();
            String query = ex.getRequestURI().getRawQuery() == null ? "" : ex.getRequestURI().getRawQuery();
            calls.add(method + " " + path);
            auth.add(ex.getRequestHeaders().getFirst("Authorization") + " " + ex.getRequestHeaders().getFirst("Paddle-Version"));
            byte[] in = ex.getRequestBody().readAllBytes();
            JsonNode body = in.length == 0 ? null : JSON.readTree(in);
            Object answer;
            if (method.equals("GET") && (path.equals("/products") || path.equals("/prices"))) {
                List<ObjectNode> all = path.equals("/products") ? products : prices;
                List<ObjectNode> active = all.stream().filter(p -> p.path("status").asString().equals("active")).toList();
                int after = query.contains("after=") ? Integer.parseInt(query.replaceAll(".*after=(\\d+).*", "$1")) : 0;
                List<ObjectNode> page = active.subList(Math.min(after, active.size()), Math.min(after + pageSize, active.size()));
                boolean more = after + pageSize < active.size();
                ObjectNode r = JSON.createObjectNode();
                r.putPOJO("data", page);
                ObjectNode pagination = r.putObject("meta").putObject("pagination");
                pagination.put("has_more", more);
                pagination.put("next", "http://127.0.0.1:" + paddle.getAddress().getPort() + path + "?after=" + (after + pageSize));
                answer = r;
            } else if (method.equals("POST") && (path.equals("/products") || path.equals("/prices"))) {
                ObjectNode made = ((ObjectNode) body).deepCopy();
                List<ObjectNode> all = path.equals("/products") ? products : prices;
                made.put("id", (path.equals("/products") ? "pro_" : "pri_") + (all.size() + 1));
                made.put("status", "active");
                all.add(made);
                answer = Map.of("data", made);
            } else if (method.equals("PATCH") && path.startsWith("/prices/") || method.equals("PATCH") && path.startsWith("/products/")) {
                List<ObjectNode> all = path.startsWith("/prices/") ? prices : products;
                String id = path.substring(path.lastIndexOf('/') + 1);
                ObjectNode found = all.stream().filter(p -> p.path("id").asString().equals(id)).findFirst().orElseThrow();
                body.properties().forEach(e -> found.set(e.getKey(), e.getValue()));
                answer = Map.of("data", found);
            } else {
                ex.sendResponseHeaders(404, -1);
                ex.close();
                return;
            }
            byte[] out = JSON.writeValueAsBytes(answer);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        paddle.start();
    }

    @AfterEach
    void stop() {
        paddle.stop(0);
    }

    private PaddleCatalog catalog(String key, String environment) {
        return new PaddleCatalog(new PaddleProperties(key, environment, "http://127.0.0.1:" + paddle.getAddress().getPort()));
    }

    private ObjectNode price(String key) {
        List<ObjectNode> found = prices.stream().filter(p -> p.path("status").asString().equals("active"))
                .filter(p -> key.equals(p.path("custom_data").path("circlo").asString(null))).toList();
        assertThat(found).as(key).hasSize(1);
        return found.get(0);
    }

    @Test
    void makesThePlansProductsAndPricesOnceAndFindsThemAgain() {
        Map<String, String> ids = catalog("pdl_sdbx_apikey_test", "sandbox").sync();

        // Owner 2026-12-12: Plus 100 GB at $3.99 / $39.99, Family 250 GB at $7.99 / $79.99, the first month free.
        assertThat(products).extracting(p -> p.path("custom_data").path("circlo").asString()).containsExactly("plus", "family");
        assertThat(products.get(0).path("name").asString()).isEqualTo("Circlo Plus");
        assertThat(products.get(0).path("tax_category").asString()).isEqualTo("standard");
        assertThat(products.get(1).path("name").asString()).isEqualTo("Circlo Family");
        assertThat(prices).hasSize(8);
        ObjectNode plusYearlyTrial = price("plus.yearly.trial");
        assertThat(plusYearlyTrial.path("product_id").asString()).isEqualTo(products.get(0).path("id").asString());
        assertThat(plusYearlyTrial.path("unit_price").path("amount").asString()).isEqualTo("3999");
        assertThat(plusYearlyTrial.path("unit_price").path("currency_code").asString()).isEqualTo("USD");
        assertThat(plusYearlyTrial.path("billing_cycle").path("interval").asString()).isEqualTo("year");
        assertThat(plusYearlyTrial.path("billing_cycle").path("frequency").asInt()).isEqualTo(1);
        assertThat(plusYearlyTrial.path("trial_period").path("interval").asString()).isEqualTo("month");
        assertThat(plusYearlyTrial.path("trial_period").path("frequency").asInt()).isEqualTo(1);
        assertThat(plusYearlyTrial.path("tax_mode").asString()).isEqualTo("account_setting");
        assertThat(plusYearlyTrial.path("description").asString()).isNotBlank();
        ObjectNode familyMonthly = price("family.monthly");
        assertThat(familyMonthly.path("unit_price").path("amount").asString()).isEqualTo("799");
        assertThat(familyMonthly.path("billing_cycle").path("interval").asString()).isEqualTo("month");
        assertThat(familyMonthly.has("trial_period")).isFalse();
        assertThat(price("plus.monthly").path("unit_price").path("amount").asString()).isEqualTo("399");
        assertThat(price("family.yearly.trial").path("unit_price").path("amount").asString()).isEqualTo("7999");
        // Every price's id, by its key, for checkout.
        assertThat(ids).hasSize(8).containsEntry("plus.yearly.trial", plusYearlyTrial.path("id").asString());
        assertThat(auth).allMatch(a -> a.equals("Bearer pdl_sdbx_apikey_test 1"));

        // Starting again finds them all and makes nothing.
        calls.clear();
        assertThat(catalog("pdl_sdbx_apikey_test", "sandbox").sync()).isEqualTo(ids);
        assertThat(calls).allMatch(c -> c.startsWith("GET "));
        assertThat(products).hasSize(2);
        assertThat(prices).hasSize(8);
    }

    @Test
    void aChangedPriceIsANewPriceAndTheOldOneIsArchived() {
        PaddleCatalog catalog = catalog("pdl_sdbx_apikey_test", "sandbox");
        catalog.sync();
        // As if Plus had been $2.99 a month before: its price no longer matches the list.
        ObjectNode old = price("plus.monthly");
        old.putObject("unit_price").put("amount", "299").put("currency_code", "USD");
        String oldId = old.path("id").asString();

        Map<String, String> ids = catalog.sync();

        assertThat(prices.stream().filter(p -> p.path("id").asString().equals(oldId)).findFirst().orElseThrow().path("status").asString())
                .isEqualTo("archived");
        assertThat(price("plus.monthly").path("unit_price").path("amount").asString()).isEqualTo("399");
        assertThat(ids.get("plus.monthly")).isNotEqualTo(oldId);
        assertThat(prices).hasSize(9);
    }

    @Test
    void leavesPricesAndProductsThatArentCirclosAlone() {
        ObjectNode theirs = JSON.createObjectNode().put("id", "pro_other").put("name", "Something else").put("status", "active");
        products.add(theirs);
        ObjectNode theirPrice = JSON.createObjectNode().put("id", "pri_other").put("product_id", "pro_other").put("status", "active");
        theirPrice.putObject("unit_price").put("amount", "100").put("currency_code", "USD");
        prices.add(theirPrice);

        catalog("pdl_sdbx_apikey_test", "sandbox").sync();

        assertThat(theirs.path("name").asString()).isEqualTo("Something else");
        assertThat(theirPrice.path("status").asString()).isEqualTo("active");
        assertThat(products).hasSize(3);
    }

    @Test
    void readsEveryPage() {
        catalog("pdl_sdbx_apikey_test", "sandbox").sync();
        pageSize = 3;
        calls.clear();
        catalog("pdl_sdbx_apikey_test", "sandbox").sync();
        assertThat(calls).allMatch(c -> c.startsWith("GET "));
        assertThat(prices).hasSize(8);
    }

    @Test
    void doesNothingWithoutAKeyOrWithAKeyForTheOtherPaddle() {
        assertThat(catalog("", "sandbox").sync()).isEmpty();
        // A live key on the sandbox, or a sandbox key in production, is a mistake: nothing is sent anywhere.
        assertThat(catalog("pdl_live_apikey_test", "sandbox").sync()).isEmpty();
        assertThat(catalog("pdl_sdbx_apikey_test", "production").sync()).isEmpty();
        assertThat(catalog("pdl_sdbx_apikey_test", "staging").sync()).isEmpty();
        assertThat(calls).isEmpty();
    }

    @Test
    void picksPaddlesAddressFromTheEnvironment() {
        assertThat(new PaddleProperties("k", "sandbox", null).apiUrl()).isEqualTo("https://sandbox-api.paddle.com");
        assertThat(new PaddleProperties("k", "production", null).apiUrl()).isEqualTo("https://api.paddle.com");
        assertThat(new PaddleProperties(null, null, null).environment()).isEqualTo("sandbox");
        assertThat(new PaddleProperties(null, null, null).apiKey()).isEmpty();
        assertThat(new ArrayList<>(Plans.PRICES).stream().map(Plans.Price::key).distinct()).hasSize(8);
    }
}

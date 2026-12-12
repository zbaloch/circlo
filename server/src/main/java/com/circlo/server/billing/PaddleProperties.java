package com.circlo.server.billing;

import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Paddle (web payments), under {@code circlo.paddle.*}. Nothing is sent to Paddle without a key.
 *
 * @param apiKey      the Paddle API key ({@code CIRCLO_PADDLE_API_KEY}, from .env only)
 * @param environment {@code sandbox} or {@code production} ({@code CIRCLO_PADDLE_ENV}); picks Paddle's address
 * @param apiUrl      Paddle's API address; set only by tests, else from the environment
 */
@ConfigurationProperties("circlo.paddle")
public record PaddleProperties(String apiKey, String environment, String apiUrl) {

    public PaddleProperties {
        apiKey = apiKey == null ? "" : apiKey.strip();
        environment = environment == null || environment.isBlank() ? "sandbox" : environment.strip().toLowerCase(Locale.ROOT);
        if (apiUrl == null || apiUrl.isBlank()) {
            apiUrl = environment.equals("production") ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
        }
    }

    /**
     * Whether the key may be used here: a key is set, the environment is one of the two, and the key is for that
     * environment (Paddle's sandbox keys say {@code _sdbx_}, live ones {@code _live_}).
     */
    boolean usable() {
        if (apiKey.isEmpty()) {
            return false;
        }
        return switch (environment) {
            case "sandbox" -> !apiKey.contains("_live_");
            case "production" -> !apiKey.contains("_sdbx_");
            default -> false;
        };
    }
}

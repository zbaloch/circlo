package com.circlo.server.web;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * Error responses carry a fixed code (and fixed details) only. Nothing from the request (names, emails, passwords,
 * text) is echoed back or logged, and stack traces never leave the server.
 */
@RestControllerAdvice
public class ApiExceptionHandler {

    @ExceptionHandler(LockedException.class)
    ResponseEntity<Map<String, Object>> locked(LockedException e) {
        return ResponseEntity.status(e.status()).header("Retry-After", Long.toString(e.retryAfterSeconds())).body(body(e));
    }

    @ExceptionHandler(ApiException.class)
    ResponseEntity<Map<String, Object>> api(ApiException e) {
        return ResponseEntity.status(e.status()).body(body(e));
    }

    private static Map<String, Object> body(ApiException e) {
        Map<String, Object> out = new LinkedHashMap<>(e.details());
        out.put("error", e.getMessage());
        return out;
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class,
            HandlerMethodValidationException.class, MethodArgumentTypeMismatchException.class})
    ResponseEntity<Map<String, String>> invalid(Exception e) {
        return ResponseEntity.badRequest().body(Map.of("error", "invalid_request"));
    }

    @ExceptionHandler(org.springframework.dao.DuplicateKeyException.class)
    ResponseEntity<Map<String, String>> duplicate(Exception e) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("error", "conflict"));
    }

    /**
     * The app closed the download (someone scrolled past a photo before it loaded): there's no one to answer, and
     * nothing went wrong, so nothing is written or logged (owner 2026-12-10; it used to log an error and a trace).
     */
    @ExceptionHandler(org.springframework.web.context.request.async.AsyncRequestNotUsableException.class)
    void clientGone(Exception e) {
        // Nothing to do.
    }

    /**
     * Anything else (security audit 2026-12-03): exception messages can hold what was sent (a mail server refusing an
     * address names it), so only the kind of failure is logged, and the answer is a fixed code. Spring's own errors
     * (404, 405, 415, …) keep their status.
     */
    @ExceptionHandler(Exception.class)
    ResponseEntity<Map<String, String>> unexpected(Exception e) {
        if (e instanceof org.springframework.web.ErrorResponse spring) {
            HttpStatus status = HttpStatus.resolve(spring.getStatusCode().value());
            return ResponseEntity.status(spring.getStatusCode()).body(Map.of("error",
                    status == null ? "error" : status.name().toLowerCase(java.util.Locale.ROOT)));
        }
        if (e instanceof org.springframework.security.access.AccessDeniedException) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "forbidden"));
        }
        LOG.error("Request failed ({})", e.getClass().getSimpleName());
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of("error", "server_error"));
    }

    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(ApiExceptionHandler.class);
}

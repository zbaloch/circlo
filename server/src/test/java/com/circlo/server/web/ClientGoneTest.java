package com.circlo.server.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.IOException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

/**
 * Owner 2026-12-10 (v1.4.1): someone scrolling past a photo before it has loaded closes the download, and every such
 * download used to log an error and a long trace, because the error handler then tried to write JSON into an image
 * answer. A download the app gave up on needs no answer and leaves nothing in the log; real failures still do.
 */
@ExtendWith(OutputCaptureExtension.class)
class ClientGoneTest {

    @RestController
    static class Images {
        @GetMapping(value = "/image", produces = MediaType.IMAGE_JPEG_VALUE)
        ResponseEntity<byte[]> image() throws AsyncRequestNotUsableException {
            throw new AsyncRequestNotUsableException("Response not usable after response errors.", new IOException("Broken pipe"));
        }

        @GetMapping("/broken")
        String broken() {
            throw new IllegalStateException("boom");
        }
    }

    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new Images()).setControllerAdvice(new ApiExceptionHandler()).build();

    @Test
    void aDownloadTheAppGaveUpOnLeavesNothingInTheLog(CapturedOutput output) throws Exception {
        mvc.perform(get("/image"));
        assertThat(output.getAll()).doesNotContain("AsyncRequestNotUsableException").doesNotContain("No converter");
    }

    @Test
    void aRealFailureIsStillLogged(CapturedOutput output) throws Exception {
        mvc.perform(get("/broken")).andExpect(status().isInternalServerError());
        assertThat(output.getAll()).contains("Request failed (IllegalStateException)");
    }
}

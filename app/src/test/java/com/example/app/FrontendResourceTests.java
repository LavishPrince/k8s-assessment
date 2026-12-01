package com.example.app;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

class FrontendResourceTests {

    private static String read(String path) throws IOException {
        ClassPathResource resource = new ClassPathResource(path);
        assertThat(resource.exists()).as(path + " should be packaged").isTrue();
        return new String(resource.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    }

    @Test
    void indexPageIsServedAsWelcomePage() throws IOException {
        String html = read("static/index.html");

        assertThat(html)
                .contains("app.js")
                .contains("styles.css");
    }

    @Test
    void frontendCallsExistingEndpoints() throws IOException {
        String script = read("static/app.js");

        List.of("/api/health", "/actuator/health")
                .forEach(path -> assertThat(script).as(path).contains(path));
    }

    @Test
    void stylesheetIsPackaged() throws IOException {
        assertThat(read("static/styles.css")).contains("--accent");
    }
}

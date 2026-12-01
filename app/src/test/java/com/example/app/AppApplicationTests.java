package com.example.app;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;

import com.example.app.controller.HealthController;

@SpringBootTest
class AppApplicationTests {

    @Test
    void contextLoads() {
    }

    @Test
    void healthEndpointReportsUp() {
        assertThat(new HealthController().health())
                .containsEntry("status", "UP")
                .containsEntry("service", "app");
    }
}

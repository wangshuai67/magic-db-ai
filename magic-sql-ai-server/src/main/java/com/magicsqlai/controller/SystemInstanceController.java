package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Exposes the identity of the current backend process for Electron startup validation.
 */
@RestController
@RequestMapping("/api/system")
public class SystemInstanceController {

    private static final String STARTUP_TOKEN_PROPERTY = "magic.startup.token";
    private final ConfigurableApplicationContext applicationContext;

    public SystemInstanceController(ConfigurableApplicationContext applicationContext) {
        this.applicationContext = applicationContext;
    }

    @GetMapping("/instance")
    public Result<Map<String, Object>> instance() {
        Map<String, Object> data = new HashMap<>();
        data.put("startupToken", System.getProperty(STARTUP_TOKEN_PROPERTY));
        data.put("pid", ProcessHandle.current().pid());
        return Result.success(data);
    }

    /**
     * Performs an authenticated graceful shutdown for the Electron-owned backend.
     * The delayed exit lets the HTTP response flush before Spring closes the H2 datasource.
     */
    @PostMapping("/shutdown")
    public Result<Void> shutdown(
            @RequestHeader(value = "X-Magic-Startup-Token", required = false) String startupToken) {
        String expectedToken = System.getProperty(STARTUP_TOKEN_PROPERTY);
        if (expectedToken == null || !expectedToken.equals(startupToken)) {
            return Result.error(403, "Invalid startup token");
        }

        CompletableFuture.delayedExecutor(50, TimeUnit.MILLISECONDS).execute(() -> {
            int exitCode = SpringApplication.exit(applicationContext);
            System.exit(exitCode);
        });
        return Result.success();
    }
}

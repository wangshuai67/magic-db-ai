package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.logging.LogLevel;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.core.env.Environment;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 系统诊断与日志接口
 */
@Slf4j
@RestController
@RequestMapping("/api/system")
@RequiredArgsConstructor
public class SystemLogController {

    private final Environment environment;

    @GetMapping("/logs")
    public Result<List<String>> getRecentLogs(@RequestParam(defaultValue = "200") int lines) {
        String logPath = resolveLogFilePath();
        if (logPath == null) {
            return Result.error("日志文件路径未配置");
        }
        try {
            List<String> lastLines = readLastLines(logPath, Math.min(lines, 2000));
            return Result.success(lastLines);
        } catch (IOException e) {
            log.warn("Failed to read log file: {}", logPath, e);
            return Result.error("读取日志失败: " + e.getMessage());
        }
    }

    @PostMapping("/log-level")
    public Result<Void> setLogLevel(@RequestParam String level) {
        try {
            LogLevel logLevel = LogLevel.valueOf(level.toUpperCase());
            LoggingSystem loggingSystem = LoggingSystem.get(getClass().getClassLoader());
            loggingSystem.setLogLevel("com.magicsqlai", logLevel);
            log.info("Log level changed to {} for com.magicsqlai", logLevel);
            return Result.success(null);
        } catch (IllegalArgumentException e) {
            return Result.error("无效的日志级别: " + level);
        }
    }

    private String resolveLogFilePath() {
        String filePath = environment.getProperty("logging.file.name");
        if (filePath != null && !filePath.isBlank()) {
            return filePath;
        }
        String userHome = System.getProperty("user.home");
        String activeProfile = environment.getProperty("spring.profiles.active", "");
        if (activeProfile.contains("electron")) {
            return userHome + "/.magic-sql-ai/logs/backend.log";
        }
        return "./logs/backend.log";
    }

    private List<String> readLastLines(String filePath, int n) throws IOException {
        List<String> lines = new ArrayList<>();
        try (RandomAccessFile raf = new RandomAccessFile(filePath, "r")) {
            long pos = raf.length() - 1;
            if (pos < 0) {
                return Collections.emptyList();
            }

            StringBuilder sb = new StringBuilder();
            int count = 0;
            while (pos >= 0 && count < n) {
                raf.seek(pos);
                int c = raf.read();
                if (c == '\n') {
                    if (sb.length() > 0) {
                        lines.add(sb.reverse().toString());
                        sb.setLength(0);
                        count++;
                    }
                } else if (c != '\r') {
                    sb.append((char) c);
                }
                pos--;
            }
            if (sb.length() > 0) {
                lines.add(sb.reverse().toString());
            }
        }
        Collections.reverse(lines);
        return lines;
    }
}

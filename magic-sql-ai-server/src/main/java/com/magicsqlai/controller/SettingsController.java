package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.service.RuntimeSettingsService;
import com.magicsqlai.service.SqlSafetySettingsService;
import com.magicsqlai.service.UserSettingService;
import com.magicsqlai.vo.RuntimeSettingsResponseVO;
import com.magicsqlai.vo.RuntimeSettingsVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/api/settings")
@RequiredArgsConstructor
public class SettingsController {

    private final SqlSafetySettingsService sqlSafetySettingsService;
    private final UserSettingService userSettingService;
    private final RuntimeSettingsService runtimeSettingsService;

    @GetMapping("/sql-safety")
    public Result<Map<String, Object>> getSqlSafety() {
        log.info("[settings] getSqlSafety");
        Map<String, Object> result = sqlSafetySettingsService.current();
        log.info("[settings] getSqlSafety success");
        return Result.success(result);
    }

    @PutMapping("/sql-safety")
    public Result<Void> updateSqlSafety(@RequestBody Map<String, Boolean> body) {
        log.info("[settings] updateSqlSafety guardEnabled={} readOnlyDefault={}",
                body != null ? body.get("guardEnabled") : null,
                body != null ? body.get("readOnlyDefault") : null);
        sqlSafetySettingsService.update(body);
        log.info("[settings] updateSqlSafety success");
        return Result.success(null);
    }

    @GetMapping("/runtime")
    public Result<RuntimeSettingsResponseVO> getRuntimeSettings() {
        log.info("[settings] getRuntimeSettings");
        RuntimeSettingsResponseVO result = runtimeSettingsService.getSettings();
        log.info("[settings] getRuntimeSettings success");
        return Result.success(result);
    }

    @PutMapping("/runtime")
    public Result<RuntimeSettingsResponseVO> updateRuntimeSettings(@RequestBody RuntimeSettingsVO body) {
        log.info("[settings] updateRuntimeSettings mode={} heapMb={}",
                body != null ? body.getBackendMaxHeapMode() : null,
                body != null ? body.getBackendMaxHeapMb() : null);
        RuntimeSettingsResponseVO result = runtimeSettingsService.saveSettings(body);
        log.info("[settings] updateRuntimeSettings success");
        return Result.success(result);
    }

    @GetMapping
    public Result<String> getSettings(@RequestParam(defaultValue = "global") String key) {
        log.info("[settings] getSettings key={}", key);
        String result = userSettingService.get(key);
        log.info("[settings] getSettings success");
        return Result.success(result);
    }

    @PutMapping
    public Result<Void> updateSettings(@RequestParam(defaultValue = "global") String key,
                                        @RequestBody String json) {
        log.info("[settings] updateSettings key={}", key);
        userSettingService.save(key, json);
        log.info("[settings] updateSettings success");
        return Result.success(null);
    }
}

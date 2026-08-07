package com.magicsqlai.controller;

import com.magicsqlai.capability.DatabaseCapabilityDto;
import com.magicsqlai.capability.DatabaseCapabilityManifest;
import com.magicsqlai.common.Result;
import com.magicsqlai.enums.DbTypeEnum;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import lombok.extern.slf4j.Slf4j;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Slf4j
@RestController
@RequestMapping("/api/db-types")
public class DatabaseTypeController {

    @GetMapping
    public Result<List<Map<String, String>>> getSupportedTypes() {
        log.info("[db-type] getSupportedTypes");
        List<Map<String, String>> types = DbTypeEnum.getSupportedTypes().stream()
                .map(e -> Map.of(
                        "name", e.name(),
                        "displayName", e.getDisplayName(),
                        "driverClass", e.getDriverClass()
                ))
                .collect(Collectors.toList());
        log.info("[db-type] getSupportedTypes resultCount={}", types != null ? types.size() : 0);
        return Result.success(types);
    }

    @GetMapping("/capabilities")
    public Result<List<DatabaseCapabilityDto>> getCapabilities() {
        List<DatabaseCapabilityDto> capabilities = DatabaseCapabilityManifest.all();
        log.info("[db-type] getCapabilities resultCount={}", capabilities.size());
        return Result.success(capabilities);
    }

    @GetMapping("/capabilities/{dbType}")
    public Result<DatabaseCapabilityDto> getCapability(@PathVariable String dbType) {
        DatabaseCapabilityDto capability = DatabaseCapabilityManifest.resolve(dbType);
        log.info("[db-type] getCapability requestedType={} resolvedType={} knownType={}",
                dbType, capability.databaseType(), capability.knownType());
        return Result.success(capability);
    }
}

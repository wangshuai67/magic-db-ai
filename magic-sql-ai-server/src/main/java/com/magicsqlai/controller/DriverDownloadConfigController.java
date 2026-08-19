package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DriverDownloadConfigDTO;
import com.magicsqlai.service.DriverDownloadConfigService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/drivers/download-config")
@RequiredArgsConstructor
public class DriverDownloadConfigController {

    private final DriverDownloadConfigService driverDownloadConfigService;

    @GetMapping
    public Result<DriverDownloadConfigDTO> getConfig() {
        return Result.success(driverDownloadConfigService.getConfig());
    }

    @PutMapping
    public Result<DriverDownloadConfigDTO> saveConfig(@RequestBody DriverDownloadConfigDTO config) {
        return Result.success(driverDownloadConfigService.saveConfig(config));
    }
}

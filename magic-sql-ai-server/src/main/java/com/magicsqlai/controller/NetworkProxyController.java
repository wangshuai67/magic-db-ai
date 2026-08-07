package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.NetworkProxyConfigService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

/**
 * 网络代理配置接口
 */
@Slf4j
@RestController
@RequestMapping("/api/network-proxy")
@RequiredArgsConstructor
public class NetworkProxyController {

    private final NetworkProxyConfigService networkProxyConfigService;

    /**
     * 获取当前代理配置（密码以掩码返回，不出机）
     */
    @GetMapping("/config")
    public Result<NetworkProxyConfigDTO> getConfig() {
        return Result.success(networkProxyConfigService.getProxyConfigForApi());
    }

    /**
     * 保存代理配置
     */
    @PutMapping("/config")
    public Result<Void> saveConfig(@RequestBody NetworkProxyConfigDTO config) {
        networkProxyConfigService.saveProxyConfig(config);
        log.info("Proxy config updated: mode={}", config.getMode());
        return Result.success();
    }

    /**
     * 获取实际生效的代理信息（用于 UI 展示）
     */
    @GetMapping("/effective")
    public Result<SystemProxyInfo> getEffective() {
        return Result.success(networkProxyConfigService.getEffectiveProxy());
    }
}

package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.SystemProxyService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 系统代理检测接口
 */
@Slf4j
@RestController
@RequestMapping("/api/system-proxy")
@RequiredArgsConstructor
public class SystemProxyController {

    private final SystemProxyService systemProxyService;

    /**
     * 检测系统代理配置
     */
    @GetMapping("/detect")
    public Result<SystemProxyInfo> detectSystemProxy() {
        SystemProxyInfo info = systemProxyService.detectSystemProxy();
        log.info("System proxy detection: detected={}, host={}, port={}, type={}, source={}",
                info.isDetected(), info.getHost(), info.getPort(), info.getType(), info.getSource());
        return Result.success(info);
    }
}

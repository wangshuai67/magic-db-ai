package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.service.MonitoringService;
import com.magicsqlai.vo.ProcessListItem;
import com.magicsqlai.vo.ServerStatusVO;
import com.magicsqlai.vo.SlowQueryItem;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/api/monitoring")
@RequiredArgsConstructor
public class MonitoringController {

    private final MonitoringService monitoringService;

    @GetMapping("/status")
    public Result<ServerStatusVO> getServerStatus(@RequestParam Long dataSourceId,
                                                   @RequestParam(required = false) String databaseName) throws SQLException {
        log.info("[monitoring] getServerStatus dataSourceId={}", dataSourceId);
        ServerStatusVO result = monitoringService.getServerStatus(dataSourceId, databaseName);
        log.info("[monitoring] getServerStatus success");
        return Result.success(result);
    }

    @GetMapping("/process-list")
    public Result<List<ProcessListItem>> getProcessList(@RequestParam Long dataSourceId) throws SQLException {
        log.info("[monitoring] getProcessList dataSourceId={}", dataSourceId);
        List<ProcessListItem> result = monitoringService.getProcessList(dataSourceId);
        log.info("[monitoring] getProcessList success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/kill-process")
    public Result<Boolean> killProcess(@RequestParam Long dataSourceId,
                                        @RequestParam String processId) throws SQLException {
        log.info("[monitoring] killProcess dataSourceId={} processId={}", dataSourceId, processId);
        Boolean result = monitoringService.killProcess(dataSourceId, processId);
        log.info("[monitoring] killProcess success result={}", result);
        return Result.success(result);
    }

    @GetMapping("/variables")
    public Result<Map<String, String>> getVariables(@RequestParam Long dataSourceId,
                                                     @RequestParam(required = false) String like) throws SQLException {
        log.info("[monitoring] getVariables dataSourceId={} like={}", dataSourceId, like);
        Map<String, String> result = monitoringService.getVariables(dataSourceId, like);
        log.info("[monitoring] getVariables success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/slow-queries")
    public Result<List<SlowQueryItem>> getSlowQueries(@RequestParam Long dataSourceId,
                                                       @RequestParam(required = false) String databaseName,
                                                       @RequestParam(required = false, defaultValue = "20") int limit) throws SQLException {
        log.info("[monitoring] getSlowQueries dataSourceId={} limit={}", dataSourceId, limit);
        List<SlowQueryItem> result = monitoringService.getSlowQueries(dataSourceId, databaseName, limit);
        log.info("[monitoring] getSlowQueries success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }
}

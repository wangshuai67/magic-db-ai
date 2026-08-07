package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.dto.SqlHistoryQueryDTO;
import com.magicsqlai.service.ExplainPlanService;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.vo.ExplainPlanVO;
import com.magicsqlai.vo.PageResult;
import com.magicsqlai.vo.ResultQueryCountVO;
import com.magicsqlai.vo.ResultQueryVO;
import com.magicsqlai.vo.SqlCancelResultVO;
import com.magicsqlai.vo.SqlCountResultVO;
import com.magicsqlai.vo.SqlHistoryVO;
import com.magicsqlai.vo.SqlResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/sql")
@RequiredArgsConstructor
public class SqlController {

    private final SqlExecutorService sqlExecutorService;
    private final ExplainPlanService explainPlanService;

    @PostMapping("/execute")
    public Result<SqlResultVO> execute(@Valid @RequestBody SqlExecuteDTO dto) {
        String sql = dto.getSql();
        log.info("[sql] execute dataSourceId={} sqlLength={}", dto.getDataSourceId(), sql != null ? sql.length() : 0);
        SqlResultVO result = sqlExecutorService.execute(dto);
        log.info("[sql] execute success success={} rowCount={}", result.getSuccess(), result.getRowCount());
        return Result.success(result);
    }

    @PostMapping("/execute/select")
    public Result<SqlResultVO> executeSelect(@Valid @RequestBody SqlExecuteDTO dto) {
        String sql = dto.getSql();
        log.info("[sql] executeSelect dataSourceId={} sqlLength={}", dto.getDataSourceId(), sql != null ? sql.length() : 0);
        SqlResultVO result = sqlExecutorService.executeSelect(dto);
        log.info("[sql] executeSelect success rowCount={}", result.getRowCount());
        return Result.success(result);
    }

    @PostMapping("/result-query/page")
    public Result<ResultQueryVO> queryResultPage(@Valid @RequestBody ResultQueryDTO dto) {
        log.info("[sql] resultQueryPage dataSourceId={} executionId={} filters={} sorts={}",
                dto.getDataSourceId(), dto.getExecutionId(),
                dto.getFilters() == null ? 0 : dto.getFilters().size(),
                dto.getSorts() == null ? 0 : dto.getSorts().size());
        return Result.success(sqlExecutorService.queryResultPage(dto));
    }

    @PostMapping("/result-query/count")
    public Result<ResultQueryCountVO> countResultRows(@Valid @RequestBody ResultQueryDTO dto) {
        log.info("[sql] countResultRows dataSourceId={} executionId={} filters={}",
                dto.getDataSourceId(), dto.getExecutionId(),
                dto.getFilters() == null ? 0 : dto.getFilters().size());
        return Result.success(sqlExecutorService.countResultRows(dto));
    }

    /**
     * 单独统计查询总行数。前端在第一页显示出来之后再按需调用，可用返回的
     * executionId 通过 {@code /executions/{id}/cancel} 单独取消统计。
     */
    @PostMapping("/count")
    public Result<SqlCountResultVO> countRows(@Valid @RequestBody SqlExecuteDTO dto) {
        log.info("[sql] countRows dataSourceId={} executionId={}", dto.getDataSourceId(), dto.getExecutionId());
        SqlCountResultVO result = sqlExecutorService.countRows(dto);
        log.info("[sql] countRows result executionId={} status={} totalState={}",
                result.getExecutionId(), result.getStatus(), result.getTotalState());
        return Result.success(result);
    }

    /**
     * 取消一次正在执行的 SQL。
     *
     * <p>必须是独立请求：正在执行的那个请求的连接已被前端 abort 或仍阻塞在读取上，
     * 没法在同一个连接里下达取消指令。
     */
    @PostMapping("/executions/{executionId}/cancel")
    public Result<SqlCancelResultVO> cancelExecution(@PathVariable String executionId) {
        log.info("[sql] cancel executionId={}", executionId);
        SqlCancelResultVO result = sqlExecutorService.cancelExecution(executionId);
        log.info("[sql] cancel result executionId={} status={}", executionId, result.getStatus());
        return Result.success(result);
    }

    @GetMapping("/history")
    public Result<List<SqlHistoryVO>> history(@RequestParam(required = false) Long dataSourceId,
                                              @RequestParam(required = false) Integer limit) {
        log.info("[sql] history dataSourceId={} limit={}", dataSourceId, limit);
        List<SqlHistoryVO> result = sqlExecutorService.getHistory(dataSourceId, limit);
        log.info("[sql] history success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/history/search")
    public Result<PageResult<SqlHistoryVO>> searchHistory(
            @RequestParam(required = false) Long dataSourceId,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Integer status,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime startTime,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime endTime,
            @RequestParam(required = false, defaultValue = "1") Integer page,
            @RequestParam(required = false, defaultValue = "20") Integer pageSize) {
        log.info("[sql] searchHistory dataSourceId={} keyword={} page={}", dataSourceId, keyword, page);
        SqlHistoryQueryDTO query = new SqlHistoryQueryDTO();
        query.setDataSourceId(dataSourceId);
        query.setKeyword(keyword);
        query.setStatus(status);
        query.setStartTime(startTime);
        query.setEndTime(endTime);
        query.setPage(page);
        query.setPageSize(pageSize);
        PageResult<SqlHistoryVO> result = sqlExecutorService.searchHistory(query);
        log.info("[sql] searchHistory success total={}", result != null ? result.getTotal() : 0);
        return Result.success(result);
    }

    @PostMapping("/explain")
    public Result<ExplainPlanVO> explain(@Valid @RequestBody SqlExecuteDTO dto) {
        String sql = dto.getSql();
        log.info("[sql] explain dataSourceId={} sqlLength={}", dto.getDataSourceId(), sql != null ? sql.length() : 0);
        ExplainPlanVO result = explainPlanService.explain(dto);
        log.info("[sql] explain success");
        return Result.success(result);
    }
}

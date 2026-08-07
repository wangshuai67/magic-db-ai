package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.SqlRewriteDTO;
import com.magicsqlai.service.SqlRewriteService;
import com.magicsqlai.vo.SqlRewriteResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

/**
 * SQL 兼容性改写 API
 */
@Slf4j
@RestController
@RequestMapping("/api/migration")
@RequiredArgsConstructor
public class SqlRewriteController {

    private final SqlRewriteService sqlRewriteService;

    /**
     * 改写 SQL 以适配目标数据库语法。
     * 规则引擎优先，可选 AI 辅助（useAi=true）。
     */
    @PostMapping("/rewrite")
    public Result<SqlRewriteResultVO> rewrite(@Valid @RequestBody SqlRewriteDTO dto) {
        log.info("收到 SQL 改写请求: {} -> {}, objectType={}, useAi={}",
                dto.getSourceDbType(), dto.getTargetDbType(), dto.getObjectType(), dto.getUseAi());

        if (dto.getSourceSql() == null || dto.getSourceSql().isBlank()) {
            return Result.error("sourceSql 不能为空");
        }
        if (dto.getSourceDbType() == null || dto.getSourceDbType().isBlank()) {
            return Result.error("sourceDbType 不能为空");
        }
        if (dto.getTargetDbType() == null || dto.getTargetDbType().isBlank()) {
            return Result.error("targetDbType 不能为空");
        }

        SqlRewriteResultVO result = sqlRewriteService.rewrite(dto);
        return Result.success(result);
    }
}

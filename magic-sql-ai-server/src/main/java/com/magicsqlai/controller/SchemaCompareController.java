package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.SchemaCompareDTO;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.SchemaCompareService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.SchemaCompareResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.sql.SQLException;

@Slf4j
@RestController
@RequestMapping("/api/schema-compare")
@RequiredArgsConstructor
public class SchemaCompareController {

    private final SchemaCompareService schemaCompareService;
    private final ToolUsageRecordService toolUsageRecordService;

    @PostMapping
    public Result<SchemaCompareResultVO> compare(@Valid @RequestBody SchemaCompareDTO dto) throws SQLException {
        Long srcDsId = dto.getSourceDataSourceId();
        String srcDb = dto.getSourceDatabaseName();
        String srcSchema = dto.getSourceSchemaName();
        Long tgtDsId = dto.getTargetDataSourceId();
        String tgtDb = dto.getTargetDatabaseName();
        String tgtSchema = dto.getTargetSchemaName();
        log.info("[schema-compare] compare sourceDs={} sourceDb={} sourceSchema={} targetDs={} targetDb={} targetSchema={}",
                srcDsId, srcDb, srcSchema, tgtDsId, tgtDb, tgtSchema);

        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("SCHEMA_COMPARE");
        record.setDataSourceId(srcDsId);
        record.setDatabaseName(srcDb);
        record.setTargetDataSourceId(tgtDsId);
        record.setTargetDatabaseName(tgtDb);
        record.setParameters("{\"action\":\"compare\"}");
        try {
            SchemaCompareResultVO result = schemaCompareService.compare(
                    srcDsId, srcDb, srcSchema, tgtDsId, tgtDb, tgtSchema);
            record.setStatus("success");
            int diffs = result.getTableDiffs() != null ? result.getTableDiffs().size() : 0;
            record.setResultSummary("{\"differences\":" + diffs + "}");
            log.info("[schema-compare] compare success differences={}", diffs);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[schema-compare] compare failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }
}
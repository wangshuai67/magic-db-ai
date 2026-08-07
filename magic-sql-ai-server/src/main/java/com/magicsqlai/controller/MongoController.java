package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.IdRequest;
import com.magicsqlai.dto.mongo.MongoCollectionDetailRequest;
import com.magicsqlai.dto.mongo.MongoCollectionRequest;
import com.magicsqlai.dto.mongo.MongoExecuteRequest;
import com.magicsqlai.service.nosql.MongoService;
import com.magicsqlai.vo.NoSqlResultVO;
import com.magicsqlai.vo.mongo.CollectionInfoVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * MongoDB 独立控制器
 * 与现有 JDBC 控制器平行，零侵入 RDBMS 逻辑
 */
@Slf4j
@RestController
@RequestMapping("/api/mongo")
@RequiredArgsConstructor
public class MongoController {

    private final MongoService mongoService;

    @PostMapping("/databases")
    public Result<List<String>> databases(@Valid @RequestBody IdRequest req) {
        log.info("[mongo] databases dataSourceId={}", req.getDataSourceId());
        List<String> result = mongoService.getDatabases(req.getDataSourceId());
        log.info("[mongo] databases success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/collections")
    public Result<List<String>> collections(@Valid @RequestBody MongoCollectionRequest req) {
        log.info("[mongo] collections dataSourceId={} database={}", req.getDataSourceId(), req.getDatabase());
        List<String> result = mongoService.getCollections(req.getDataSourceId(), req.getDatabase());
        log.info("[mongo] collections success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/collection-info")
    public Result<CollectionInfoVO> collectionInfo(@Valid @RequestBody MongoCollectionDetailRequest req) {
        log.info("[mongo] collectionInfo dataSourceId={} collection={}", req.getDataSourceId(), req.getCollection());
        CollectionInfoVO result = mongoService.getCollectionInfo(req);
        log.info("[mongo] collectionInfo success");
        return Result.success(result);
    }

    @PostMapping("/execute")
    public Result<NoSqlResultVO> execute(@Valid @RequestBody MongoExecuteRequest req) {
        String script = req.getScript();
        log.info("[mongo] execute dataSourceId={} scriptLength={}", req.getDataSourceId(), script != null ? script.length() : 0);
        NoSqlResultVO result = mongoService.execute(req);
        log.info("[mongo] execute success");
        return Result.success(result);
    }

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@Valid @RequestBody DataSourceDTO req) {
        log.info("[mongo] testConnection id={}", req.getId());
        Boolean result;
        if (req.getId() != null) {
            result = mongoService.testConnection(req.getId());
        } else {
            result = mongoService.testConnection(req);
        }
        log.info("[mongo] testConnection success result={}", result);
        return Result.success(result);
    }
}

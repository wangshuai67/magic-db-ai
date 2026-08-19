package com.magicsqlai.vector.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.IdRequest;
import com.magicsqlai.vector.dto.VectorCollectionRequest;
import com.magicsqlai.vector.dto.VectorQueryRequest;
import com.magicsqlai.vector.service.VectorService;
import com.magicsqlai.vector.vo.VectorCollectionVO;
import com.magicsqlai.vo.NoSqlResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 向量库（第一期：Qdrant）独立控制器
 * 与现有 JDBC 控制器平行，零侵入 RDBMS 逻辑
 */
@Slf4j
@RestController
@RequestMapping("/api/vector")
@RequiredArgsConstructor
public class VectorController {

    private final VectorService vectorService;

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@Valid @RequestBody DataSourceDTO req) {
        log.info("[vector] testConnection id={} host={}", req.getId(), req.getHost());
        Boolean result;
        if (req.getId() != null) {
            result = vectorService.testConnection(req.getId());
        } else {
            result = vectorService.testConnection(req);
        }
        log.info("[vector] testConnection success result={}", result);
        return Result.success(result);
    }

    @PostMapping("/collections")
    public Result<List<VectorCollectionVO>> collections(@Valid @RequestBody IdRequest req) {
        log.info("[vector] collections dataSourceId={}", req.getDataSourceId());
        List<VectorCollectionVO> result = vectorService.collections(req.getDataSourceId());
        log.info("[vector] collections success resultCount={}", result.size());
        return Result.success(result);
    }

    @PostMapping("/collection-detail")
    public Result<VectorCollectionVO> collectionDetail(@Valid @RequestBody VectorCollectionRequest req) {
        log.info("[vector] collectionDetail dataSourceId={} collection={}", req.getDataSourceId(), req.getCollection());
        VectorCollectionVO result = vectorService.collectionDetail(req);
        log.info("[vector] collectionDetail success dimension={}", result.getDimension());
        return Result.success(result);
    }

    @PostMapping("/query")
    public Result<NoSqlResultVO> query(@Valid @RequestBody VectorQueryRequest req) {
        String query = req.getQuery();
        log.info("[vector] query dataSourceId={} queryLength={}", req.getDataSourceId(), query != null ? query.length() : 0);
        NoSqlResultVO result = vectorService.query(req);
        log.info("[vector] query success rowCount={}", result.getRowCount());
        return Result.success(result);
    }
}

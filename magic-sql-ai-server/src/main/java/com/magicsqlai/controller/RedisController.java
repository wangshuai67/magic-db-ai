package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.IdRequest;
import com.magicsqlai.dto.redis.RedisExecuteRequest;
import com.magicsqlai.dto.redis.RedisKeyDetailRequest;
import com.magicsqlai.dto.redis.RedisKeyScanRequest;
import com.magicsqlai.dto.redis.RedisKeyUpdateRequest;
import com.magicsqlai.service.nosql.RedisService;
import com.magicsqlai.vo.NoSqlResultVO;
import com.magicsqlai.vo.redis.RedisDbInfoVO;
import com.magicsqlai.vo.redis.RedisKeyDetailVO;
import com.magicsqlai.vo.redis.RedisKeyScanResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * Redis 独立控制器
 * 与现有 JDBC 控制器平行，零侵入 RDBMS 逻辑
 */
@Slf4j
@RestController
@RequestMapping("/api/redis")
@RequiredArgsConstructor
public class RedisController {

    private final RedisService redisService;

    @PostMapping("/databases")
    public Result<List<RedisDbInfoVO>> databases(@Valid @RequestBody IdRequest req) {
        log.info("[redis] databases dataSourceId={}", req.getDataSourceId());
        List<RedisDbInfoVO> result = redisService.getDatabases(req.getDataSourceId());
        log.info("[redis] databases success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/keys")
    public Result<RedisKeyScanResultVO> keys(@Valid @RequestBody RedisKeyScanRequest req) {
        log.info("[redis] keys dataSourceId={} pattern={}", req.getDataSourceId(), req.getPattern());
        RedisKeyScanResultVO result = redisService.scanKeys(req);
        log.info("[redis] keys success count={}", result != null ? result.getKeys().size() : 0);
        return Result.success(result);
    }

    @PostMapping("/key-detail")
    public Result<RedisKeyDetailVO> keyDetail(@Valid @RequestBody RedisKeyDetailRequest req) {
        log.info("[redis] keyDetail dataSourceId={} key={}", req.getDataSourceId(), req.getKey());
        RedisKeyDetailVO result = redisService.getKeyDetail(req);
        log.info("[redis] keyDetail success");
        return Result.success(result);
    }

    @PostMapping("/key-update")
    public Result<RedisKeyDetailVO> keyUpdate(@Valid @RequestBody RedisKeyUpdateRequest req) {
        log.info("[redis] keyUpdate dataSourceId={} key={} type={}", req.getDataSourceId(), req.getKey(), req.getType());
        RedisKeyDetailVO result = redisService.updateKey(req);
        log.info("[redis] keyUpdate success");
        return Result.success(result);
    }

    @PostMapping("/execute")
    public Result<NoSqlResultVO> execute(@Valid @RequestBody RedisExecuteRequest req) {
        String command = req.getCommand();
        log.info("[redis] execute dataSourceId={} commandLength={}", req.getDataSourceId(), command != null ? command.length() : 0);
        NoSqlResultVO result = redisService.execute(req);
        log.info("[redis] execute success");
        return Result.success(result);
    }

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@Valid @RequestBody DataSourceDTO req) {
        log.info("[redis] testConnection id={}", req.getId());
        Boolean result;
        if (req.getId() != null) {
            result = redisService.testConnection(req.getId());
        } else {
            result = redisService.testConnection(req);
        }
        log.info("[redis] testConnection success result={}", result);
        return Result.success(result);
    }
}

package com.magicsqlai.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.common.Result;
import com.magicsqlai.entity.SavedQuery;
import com.magicsqlai.mapper.SavedQueryMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/saved-queries")
@RequiredArgsConstructor
public class SavedQueryController {

    private final SavedQueryMapper savedQueryMapper;

    @GetMapping
    public Result<List<SavedQuery>> list(
            @RequestParam(required = false) Long dataSourceId,
            @RequestParam(required = false) String databaseName,
            @RequestParam(required = false) String schemaName) {
        log.info("[saved-query] list dataSourceId={} databaseName={}", dataSourceId, databaseName);
        LambdaQueryWrapper<SavedQuery> wrapper = new LambdaQueryWrapper<>();
        if (dataSourceId != null) {
            wrapper.eq(SavedQuery::getDataSourceId, dataSourceId);
        }
        if (databaseName != null && !databaseName.isBlank()) {
            wrapper.eq(SavedQuery::getDatabaseName, databaseName);
        }
        if (schemaName != null && !schemaName.isBlank()) {
            wrapper.eq(SavedQuery::getSchemaName, schemaName);
        }
        wrapper.orderByDesc(SavedQuery::getUpdateTime);
        List<SavedQuery> result = savedQueryMapper.selectList(wrapper);
        log.info("[saved-query] list success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping
    public Result<SavedQuery> create(@RequestBody SavedQuery query) {
        log.info("[saved-query] create name={}", query.getName());
        query.setId(null);
        query.setCreateTime(LocalDateTime.now());
        query.setUpdateTime(LocalDateTime.now());
        savedQueryMapper.insert(query);
        log.info("[saved-query] create success id={}", query.getId());
        return Result.success(query);
    }

    @PutMapping("/{id}")
    public Result<SavedQuery> update(@PathVariable Long id, @RequestBody SavedQuery query) {
        log.info("[saved-query] update id={} name={}", id, query.getName());
        query.setId(id);
        query.setUpdateTime(LocalDateTime.now());
        query.setCreateTime(null);
        savedQueryMapper.updateById(query);
        log.info("[saved-query] update success");
        return Result.success(query);
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        log.info("[saved-query] delete id={}", id);
        savedQueryMapper.deleteById(id);
        log.info("[saved-query] delete success");
        return Result.success();
    }
}

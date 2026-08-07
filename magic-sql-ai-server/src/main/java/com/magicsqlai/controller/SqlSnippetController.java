package com.magicsqlai.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.common.Result;
import com.magicsqlai.entity.SqlSnippet;
import com.magicsqlai.mapper.SqlSnippetMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/snippets")
@RequiredArgsConstructor
public class SqlSnippetController {

    private final SqlSnippetMapper snippetMapper;

    @GetMapping
    public Result<List<SqlSnippet>> list(@RequestParam(required = false) String category,
                                          @RequestParam(required = false) String keyword) {
        log.info("[snippet] list category={} keyword={}", category, keyword);
        LambdaQueryWrapper<SqlSnippet> wrapper = new LambdaQueryWrapper<>();
        if (category != null && !category.isBlank()) {
            wrapper.eq(SqlSnippet::getCategory, category);
        }
        if (keyword != null && !keyword.isBlank()) {
            wrapper.and(w -> w.like(SqlSnippet::getTitle, keyword).or().like(SqlSnippet::getContent, keyword));
        }
        wrapper.orderByAsc(SqlSnippet::getSortOrder).orderByDesc(SqlSnippet::getUpdateTime);
        List<SqlSnippet> result = snippetMapper.selectList(wrapper);
        log.info("[snippet] list success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/categories")
    public Result<List<String>> listCategories() {
        log.info("[snippet] listCategories");
        List<String> result = snippetMapper.selectList(
                new LambdaQueryWrapper<SqlSnippet>().select(SqlSnippet::getCategory).groupBy(SqlSnippet::getCategory)
        ).stream().map(SqlSnippet::getCategory).filter(c -> c != null && !c.isBlank()).toList();
        log.info("[snippet] listCategories success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping
    public Result<SqlSnippet> create(@RequestBody SqlSnippet snippet) {
        log.info("[snippet] create title={}", snippet.getTitle());
        snippet.setId(null);
        snippet.setCreateTime(null);
        snippet.setUpdateTime(null);
        snippetMapper.insert(snippet);
        log.info("[snippet] create success id={}", snippet.getId());
        return Result.success(snippet);
    }

    @PutMapping("/{id}")
    public Result<SqlSnippet> update(@PathVariable Long id, @RequestBody SqlSnippet snippet) {
        log.info("[snippet] update id={} title={}", id, snippet.getTitle());
        snippet.setId(id);
        snippet.setCreateTime(null);
        snippet.setUpdateTime(null);
        snippetMapper.updateById(snippet);
        log.info("[snippet] update success");
        return Result.success(snippet);
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        log.info("[snippet] delete id={}", id);
        snippetMapper.deleteById(id);
        log.info("[snippet] delete success");
        return Result.success();
    }
}

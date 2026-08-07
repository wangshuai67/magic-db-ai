package com.magicsqlai.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.Result;
import com.magicsqlai.entity.BiDashboard;
import com.magicsqlai.mapper.BiDashboardMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * BI 仪表盘 CRUD（TASK-040）。
 *
 * <p>看板只存部件定义与布局；结果数据由前端按部件 SQL 走既有 /api/sql/execute/select
 * 重新执行，所以这里没有"刷新"接口——刷新等于前端重跑一遍 SQL。
 */
@Slf4j
@RestController
@RequestMapping("/api/bi/dashboard")
@RequiredArgsConstructor
public class BiDashboardController {

    /** 布局 JSON 上限，与 user_settings 保持一致的 64KB 口径。 */
    private static final int MAX_LAYOUT_BYTES = 64 * 1024;

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final BiDashboardMapper dashboardMapper;

    @GetMapping("/list")
    public Result<List<BiDashboard>> list(@RequestParam(required = false) String keyword) {
        log.info("[bi-dashboard] list keyword={}", keyword);
        LambdaQueryWrapper<BiDashboard> wrapper = new LambdaQueryWrapper<>();
        if (keyword != null && !keyword.isBlank()) {
            wrapper.and(w -> w.like(BiDashboard::getName, keyword)
                    .or().like(BiDashboard::getDescription, keyword));
        }
        wrapper.orderByDesc(BiDashboard::getUpdateTime);
        List<BiDashboard> result = dashboardMapper.selectList(wrapper);
        log.info("[bi-dashboard] list success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/{id}")
    public Result<BiDashboard> detail(@PathVariable Long id) {
        log.info("[bi-dashboard] detail id={}", id);
        BiDashboard dashboard = dashboardMapper.selectById(id);
        if (dashboard == null) {
            throw new BusinessException(404, "看板不存在或已删除: " + id);
        }
        return Result.success(dashboard);
    }

    @PostMapping
    public Result<BiDashboard> create(@RequestBody BiDashboard dashboard) {
        log.info("[bi-dashboard] create name={}", dashboard.getName());
        validateName(dashboard.getName());
        dashboard.setLayout(normalizeLayout(dashboard.getLayout()));
        dashboard.setId(null);
        dashboard.setCreateTime(null);
        dashboard.setUpdateTime(null);
        dashboard.setDeleted(null);
        dashboardMapper.insert(dashboard);
        log.info("[bi-dashboard] create success id={}", dashboard.getId());
        return Result.success(dashboard);
    }

    @PutMapping("/{id}")
    public Result<BiDashboard> update(@PathVariable Long id, @RequestBody BiDashboard dashboard) {
        log.info("[bi-dashboard] update id={} name={}", id, dashboard.getName());
        if (dashboardMapper.selectById(id) == null) {
            throw new BusinessException(404, "看板不存在或已删除: " + id);
        }
        validateName(dashboard.getName());
        dashboard.setLayout(normalizeLayout(dashboard.getLayout()));
        dashboard.setId(id);
        dashboard.setCreateTime(null);
        dashboard.setUpdateTime(null);
        dashboard.setDeleted(null);
        dashboardMapper.updateById(dashboard);
        log.info("[bi-dashboard] update success id={}", id);
        return Result.success(dashboardMapper.selectById(id));
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        log.info("[bi-dashboard] delete id={}", id);
        dashboardMapper.deleteById(id);
        log.info("[bi-dashboard] delete success id={}", id);
        return Result.success();
    }

    private void validateName(String name) {
        if (name == null || name.isBlank()) {
            throw new BusinessException(400, "看板名称不能为空");
        }
        if (name.length() > 200) {
            throw new BusinessException(400, "看板名称长度不能超过 200 个字符");
        }
    }

    /**
     * 布局必须是 JSON 数组且不超过 64KB。空值统一收敛成 "[]"，
     * 让前端拿到的 layout 永远可直接 JSON.parse，不用到处判空。
     */
    private String normalizeLayout(String layout) {
        if (layout == null || layout.isBlank()) {
            return "[]";
        }
        if (layout.getBytes(StandardCharsets.UTF_8).length > MAX_LAYOUT_BYTES) {
            throw new BusinessException(400, "看板布局超过 64KB 上限，请减少部件数量");
        }
        JsonNode parsed;
        try {
            parsed = MAPPER.readTree(layout);
        } catch (Exception e) {
            throw new BusinessException(400, "看板布局不是合法 JSON: " + e.getMessage());
        }
        if (parsed == null || !parsed.isArray()) {
            throw new BusinessException(400, "看板布局必须是 JSON 数组");
        }
        return layout;
    }
}

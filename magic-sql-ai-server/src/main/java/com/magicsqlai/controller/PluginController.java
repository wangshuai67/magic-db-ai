package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.entity.Plugin;
import com.magicsqlai.service.PluginService;
import com.magicsqlai.vo.PluginMarketItemVO;
import com.magicsqlai.vo.PluginToolVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/plugins")
@RequiredArgsConstructor
public class PluginController {

    private final PluginService pluginService;

    @GetMapping("/market")
    public Result<List<PluginMarketItemVO>> market() {
        log.info("[plugin] market list");
        List<PluginMarketItemVO> result = pluginService.listMarket();
        log.info("[plugin] market list success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/market/{pluginKey}/install")
    public Result<Plugin> installFromMarket(@PathVariable String pluginKey) {
        log.info("[plugin] installFromMarket key={}", pluginKey);
        Plugin result = pluginService.installFromMarket(pluginKey);
        log.info("[plugin] installFromMarket success");
        return Result.success(result);
    }

    @GetMapping("/tools/catalog")
    public Result<List<PluginToolVO>> toolCatalog() {
        log.info("[plugin] tools catalog");
        List<PluginToolVO> result = pluginService.listInstalledTools();
        log.info("[plugin] tools catalog success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping
    public Result<Plugin> install(@RequestBody Plugin plugin) {
        log.info("[plugin] install key={}", plugin.getPluginKey());
        Plugin result = pluginService.install(plugin);
        log.info("[plugin] install success");
        return Result.success(result);
    }

    @GetMapping
    public Result<List<Plugin>> list(@RequestParam(required = false) String category) {
        log.info("[plugin] list category={}", category);
        List<Plugin> result;
        if (category != null && !category.isBlank()) {
            result = pluginService.listByCategory(category);
        } else {
            result = pluginService.listAll();
        }
        log.info("[plugin] list success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/{pluginKey}")
    public Result<Plugin> getByKey(@PathVariable String pluginKey) {
        log.info("[plugin] getByKey pluginKey={}", pluginKey);
        Plugin result = pluginService.getByKey(pluginKey);
        log.info("[plugin] getByKey success");
        return Result.success(result);
    }

    @PostMapping("/{id}/status")
    public Result<Void> toggleStatus(@PathVariable Long id, @RequestParam String status) {
        log.info("[plugin] toggleStatus id={} status={}", id, status);
        pluginService.toggleStatus(id, status);
        log.info("[plugin] toggleStatus success");
        return Result.success();
    }

    @DeleteMapping("/{id}")
    public Result<Void> uninstall(@PathVariable Long id) {
        log.info("[plugin] uninstall id={}", id);
        pluginService.uninstall(id);
        log.info("[plugin] uninstall success");
        return Result.success();
    }
}

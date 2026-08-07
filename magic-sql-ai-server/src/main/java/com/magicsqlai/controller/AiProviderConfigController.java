package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.AiProviderConfigDTO;
import com.magicsqlai.dto.ProviderModelsQueryDTO;
import com.magicsqlai.vo.AiProviderConfigVO;
import com.magicsqlai.vo.AiProviderPresetVO;
import com.magicsqlai.vo.ProviderListVO;
import com.magicsqlai.vo.ProviderModelsVO;
import com.magicsqlai.service.AiProviderConfigService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * AI 供应商配置管理控制器
 */
@Slf4j
@RestController
@RequestMapping("/api/ai/provider-configs")
@RequiredArgsConstructor
public class AiProviderConfigController {

    private final AiProviderConfigService aiProviderConfigService;

    /**
     * 列出所有启用的供应商
     */
    @GetMapping
    public Result<List<AiProviderConfigVO>> listEnabled() {
        log.info("[ai-provider] listEnabled");
        List<AiProviderConfigVO> result = aiProviderConfigService.listEnabled();
        log.info("[ai-provider] listEnabled resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    /**
     * 列出所有供应商（含已禁用）
     */
    @GetMapping("/all")
    public Result<List<AiProviderConfigVO>> listAll() {
        log.info("[ai-provider] listAll");
        List<AiProviderConfigVO> result = aiProviderConfigService.listAll();
        log.info("[ai-provider] listAll resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    /**
     * 保存或更新供应商配置
     */
    @PostMapping
    public Result<Void> saveOrUpdate(@RequestBody AiProviderConfigDTO dto) {
        log.info("[ai-provider] saveOrUpdate id={} providerName={}", dto.getId(), dto.getProviderName());
        aiProviderConfigService.saveOrUpdateProvider(dto);
        log.info("[ai-provider] saveOrUpdate success");
        return Result.success();
    }

    /**
     * 删除供应商配置（仅允许删除非内置配置）
     */
    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        log.info("[ai-provider] delete id={}", id);
        aiProviderConfigService.deleteProvider(id);
        log.info("[ai-provider] delete success");
        return Result.success();
    }

    /**
     * 获取内置供应商模板列表（用于"添加"下拉选择）
     */
    @GetMapping("/templates")
    public Result<List<ProviderListVO>> templates() {
        log.info("[ai-provider] templates");
        List<ProviderListVO> result = aiProviderConfigService.listTemplates();
        log.info("[ai-provider] templates resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    /**
     * 设为默认供应商
     */
    @PostMapping("/{id}/default")
    public Result<Void> setDefault(@PathVariable Long id) {
        log.info("[ai-provider] setDefault id={}", id);
        aiProviderConfigService.setDefaultProvider(id);
        log.info("[ai-provider] setDefault success");
        return Result.success();
    }

    /**
     * 测试供应商连接
     */
    @PostMapping("/{id}/test")
    public Result<String> test(@PathVariable Long id) {
        log.info("[ai-provider] test id={}", id);
        // 失败由 testProvider 抛 BusinessException，GlobalExceptionHandler 回非 200 业务码，
        // 因此这行只在真正连通时才会执行——不要改回"拿到字符串就记 success"
        String result = aiProviderConfigService.testProvider(id);
        log.info("[ai-provider] test success: {}", result);
        return Result.success(result);
    }

    /**
     * 获取供应商当前可用模型列表（优先实时拉取，失败回退内置候选）
     */
    @PostMapping("/models")
    public Result<ProviderModelsVO> models(@RequestBody ProviderModelsQueryDTO query) {
        log.info("[ai-provider] models id={} providerKey={}", query.getId(), query.getProviderKey());
        ProviderModelsVO result = aiProviderConfigService.listModels(query);
        log.info("[ai-provider] models source={} count={}", result.getSource(),
                result.getModels() == null ? 0 : result.getModels().size());
        return Result.success(result);
    }

    /**
     * 获取内置供应商预设（表单预填与模型候选兜底）
     */
    @GetMapping("/presets")
    public Result<List<AiProviderPresetVO>> presets() {
        log.info("[ai-provider] presets");
        List<AiProviderPresetVO> result = aiProviderConfigService.listPresets();
        log.info("[ai-provider] presets resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }
}

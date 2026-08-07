package com.magicsqlai.service;

import com.magicsqlai.dto.AiProviderConfigDTO;
import com.magicsqlai.dto.ProviderModelsQueryDTO;
import com.magicsqlai.entity.AiProviderConfig;
import com.magicsqlai.vo.AiProviderConfigVO;
import com.magicsqlai.vo.AiProviderPresetVO;
import com.magicsqlai.vo.ProviderListVO;
import com.magicsqlai.vo.ProviderModelsVO;

import java.util.List;

/**
 * AI 供应商配置管理服务
 */
public interface AiProviderConfigService {

    /**
     * 列出所有启用的供应商
     */
    List<AiProviderConfigVO> listEnabled();

    /**
     * 列出所有供应商（含已禁用）
     */
    List<AiProviderConfigVO> listAll();

    /**
     * 获取默认供应商配置
     */
    AiProviderConfig getDefault();

    /**
     * 根据 providerKey 查找启用的供应商
     */
    AiProviderConfig findByKey(String providerKey);

    /**
     * 保存或更新供应商配置
     */
    void saveOrUpdateProvider(AiProviderConfigDTO dto);

    /**
     * 删除供应商配置（仅允许删除非内置配置）
     */
    void deleteProvider(Long id);

    /**
     * 获取内置供应商模板列表
     */
    List<ProviderListVO> listTemplates();

    /**
     * 设为默认供应商
     */
    void setDefaultProvider(Long id);

    /**
     * 测试供应商连接
     */
    String testProvider(Long id);

    /**
     * 列出供应商当前可用的模型。
     *
     * <p>优先实时调用供应商的 models 接口，失败时回退到内置候选，
     * 通过返回值的 {@code source} 字段区分。</p>
     */
    ProviderModelsVO listModels(ProviderModelsQueryDTO query);

    /**
     * 内置供应商预设列表（表单预填 + 模型候选兜底）
     */
    List<AiProviderPresetVO> listPresets();
}

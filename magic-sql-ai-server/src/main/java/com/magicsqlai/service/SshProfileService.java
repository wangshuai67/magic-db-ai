package com.magicsqlai.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.magicsqlai.dto.SshProfileDTO;
import com.magicsqlai.entity.SshProfile;
import com.magicsqlai.vo.SshProfileVO;

import java.util.List;

public interface SshProfileService extends IService<SshProfile> {

    /**
     * 创建 SSH 配置
     */
    SshProfileVO create(SshProfileDTO dto);

    /**
     * 更新 SSH 配置（密钥留空时保留旧值）
     */
    SshProfileVO update(Long id, SshProfileDTO dto);

    /**
     * 删除 SSH 配置（仍被数据源引用时拒绝删除）
     */
    void delete(Long id);

    /**
     * 获取详情
     */
    SshProfileVO getDetail(Long id);

    /**
     * 获取列表
     */
    List<SshProfileVO> listAll();

    /**
     * 获取实体（含加密密钥，供运行时建立隧道使用）
     */
    SshProfile getEntity(Long id);

    /**
     * 统计引用该配置的数据源数量
     */
    long countReferences(Long id);
}

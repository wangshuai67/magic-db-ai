package com.magicsqlai.service;

import com.magicsqlai.dto.MigrationExecuteDTO;
import com.magicsqlai.vo.MigrationExecuteResultVO;

/**
 * 迁移执行服务 — 端到端结构+数据迁移
 */
public interface MigrationExecuteService {
    /**
     * 执行迁移（同步执行，适合小数据量）。
     * 大数据量场景应走异步任务 + 进度轮询。
     */
    MigrationExecuteResultVO execute(MigrationExecuteDTO dto);
}

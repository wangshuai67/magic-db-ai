package com.magicsqlai.service;

import com.magicsqlai.dto.SqlRewriteDTO;
import com.magicsqlai.vo.SqlRewriteResultVO;

/**
 * SQL 兼容性改写服务：跨库语法转换（信创迁移场景）
 */
public interface SqlRewriteService {

    /**
     * 改写 SQL 以适配目标数据库语法。
     * 先走确定性规则引擎；对规则无法覆盖的部分（如 PL/SQL 过程体）可选调用 AI 辅助。
     */
    SqlRewriteResultVO rewrite(SqlRewriteDTO dto);
}

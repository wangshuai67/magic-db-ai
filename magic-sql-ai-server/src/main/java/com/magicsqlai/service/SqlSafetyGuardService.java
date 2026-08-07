package com.magicsqlai.service;

import com.magicsqlai.vo.SqlSafetyCheckVO;

/**
 * SQL 安全防护服务。
 */
public interface SqlSafetyGuardService {

    /**
     * 对 SQL 进行风险检测（无方言上下文，走 scanner 兜底）。
     *
     * @param sql SQL 文本
     * @return 安全检测结果
     */
    SqlSafetyCheckVO inspect(String sql);

    /**
     * 对 SQL 进行风险检测（带方言上下文，优先 Druid AST，失败时 scanner 兜底）。
     *
     * @param sql    SQL 文本
     * @param dbType 数据库类型（enum name 或 displayName，如 "MYSQL" / "MySQL"；null 时不猜方言，直接走 scanner）
     * @return 安全检测结果
     */
    SqlSafetyCheckVO inspect(String sql, String dbType);
}

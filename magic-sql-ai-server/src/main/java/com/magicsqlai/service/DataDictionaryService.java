package com.magicsqlai.service;

import java.sql.SQLException;
import java.util.List;

public interface DataDictionaryService {

    /**
     * 生成数据字典
     *
     * @param dataSourceId 数据源ID
     * @param databaseName 数据库名
     * @param schemaName   schema名（可选）
     * @param tableNames   指定表名列表（可选，空=全表）
     * @param format       输出格式：html / markdown
     * @return 数据字典内容
     */
    String generateDictionary(Long dataSourceId, String databaseName, String schemaName,
                              List<String> tableNames, String format) throws SQLException;
}

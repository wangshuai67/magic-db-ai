package com.magicsqlai.service;

import com.magicsqlai.dto.RoutineSourceSaveDTO;
import com.magicsqlai.vo.RoutineSourceSaveVO;
import com.magicsqlai.vo.RoutineSourceVO;

import java.sql.SQLException;

public interface RoutineSourceService {

    default RoutineSourceVO getSource(Long dataSourceId, String databaseName, String schemaName,
                                      String objectKind, String objectName) throws SQLException {
        return getSource(dataSourceId, databaseName, schemaName, objectKind, objectName, null);
    }

    /**
     * 读取过程 / 函数源码。
     *
     * @param argSignature 可选的参数类型签名，用于 PostgreSQL 重载函数精确定位，
     *                     形如 {@code "integer, text"} 或 {@code "fn(integer, text)"}。
     *                     为空时若存在多个重载，返回全部定义。
     */
    RoutineSourceVO getSource(Long dataSourceId, String databaseName, String schemaName,
                              String objectKind, String objectName, String argSignature) throws SQLException;

    String previewSource(RoutineSourceSaveDTO request);

    RoutineSourceSaveVO saveSource(RoutineSourceSaveDTO request) throws SQLException;
}

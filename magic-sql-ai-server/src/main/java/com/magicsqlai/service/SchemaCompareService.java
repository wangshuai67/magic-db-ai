package com.magicsqlai.service;

import com.magicsqlai.vo.SchemaCompareResultVO;

import java.sql.SQLException;

public interface SchemaCompareService {

    SchemaCompareResultVO compare(Long sourceDataSourceId, String sourceDatabaseName, String sourceSchemaName,
                                  Long targetDataSourceId, String targetDatabaseName,
                                  String targetSchemaName) throws SQLException;
}

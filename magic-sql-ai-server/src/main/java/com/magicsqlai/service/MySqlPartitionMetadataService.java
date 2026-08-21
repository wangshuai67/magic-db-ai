package com.magicsqlai.service;

import com.magicsqlai.vo.mysql.MySqlPartitionVO;

import java.sql.SQLException;
import java.util.List;

public interface MySqlPartitionMetadataService {

    List<MySqlPartitionVO> getPartitions(Long dataSourceId, String databaseName, String tableName)
            throws SQLException;
}

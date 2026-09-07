package com.magicsqlai.service;

import com.magicsqlai.dto.DataGeneratorDTO;
import com.magicsqlai.vo.DataGeneratorTaskVO;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

public interface DataGeneratorService {
    List<Map<String, Object>> preview(DataGeneratorDTO dto) throws SQLException;
    int execute(DataGeneratorDTO dto) throws SQLException;
    DataGeneratorTaskVO createTask(DataGeneratorDTO dto);
    List<DataGeneratorTaskVO> listTasks();
    DataGeneratorTaskVO getTask(String taskId);
    DataGeneratorTaskVO cancelTask(String taskId);
    void deleteTask(String taskId);
    List<DataGeneratorDTO.ColumnRule> inferRules(Long dataSourceId, String databaseName, String schemaName, String tableName) throws SQLException;
}

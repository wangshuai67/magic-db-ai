package com.magicsqlai.service;

import com.magicsqlai.vo.ProcessListItem;
import com.magicsqlai.vo.ServerStatusVO;
import com.magicsqlai.vo.SlowQueryItem;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;

public interface MonitoringService {

    ServerStatusVO getServerStatus(Long dataSourceId, String databaseName) throws SQLException;

    List<ProcessListItem> getProcessList(Long dataSourceId) throws SQLException;

    boolean killProcess(Long dataSourceId, String processId) throws SQLException;

    Map<String, String> getVariables(Long dataSourceId, String like) throws SQLException;

    List<SlowQueryItem> getSlowQueries(Long dataSourceId, String databaseName, int limit) throws SQLException;
}

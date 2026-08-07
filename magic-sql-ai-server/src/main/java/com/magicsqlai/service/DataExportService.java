package com.magicsqlai.service;

import com.magicsqlai.dto.DataExportRequest;
import com.magicsqlai.vo.DataExportEstimateVO;
import com.magicsqlai.vo.DataExportTaskVO;
import com.magicsqlai.vo.PageResult;

import java.nio.file.Path;

public interface DataExportService {

    DataExportEstimateVO estimate(DataExportRequest request);

    DataExportTaskVO createTask(DataExportRequest request);

    PageResult<DataExportTaskVO> listTasks(String status, Long dataSourceId, String keyword, int page, int pageSize);

    DataExportTaskVO getTask(String taskId);

    Path getTaskFile(String taskId);

    void deleteTask(String taskId);
}

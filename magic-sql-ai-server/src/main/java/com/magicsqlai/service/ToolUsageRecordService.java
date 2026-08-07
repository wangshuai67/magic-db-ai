package com.magicsqlai.service;

import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.vo.PageResult;

import java.time.LocalDateTime;

public interface ToolUsageRecordService {

    ToolUsageRecord saveRecord(ToolUsageRecord record);

    PageResult<ToolUsageRecord> listRecords(String toolType, Long dataSourceId, String status,
                                             LocalDateTime startTime, LocalDateTime endTime,
                                             int page, int pageSize);

    ToolUsageRecord getRecord(Long id);

    void deleteRecord(Long id);

    int deleteRecordsByType(String toolType, LocalDateTime before);
}
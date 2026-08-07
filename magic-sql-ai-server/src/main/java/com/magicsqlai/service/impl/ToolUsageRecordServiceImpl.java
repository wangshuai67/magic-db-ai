package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.mapper.ToolUsageRecordMapper;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.PageResult;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class ToolUsageRecordServiceImpl implements ToolUsageRecordService {

    private final ToolUsageRecordMapper mapper;

    @Override
    public ToolUsageRecord saveRecord(ToolUsageRecord record) {
        record.setCreateTime(LocalDateTime.now());
        mapper.insert(record);
        return record;
    }

    @Override
    public PageResult<ToolUsageRecord> listRecords(String toolType, Long dataSourceId, String status,
                                                     LocalDateTime startTime, LocalDateTime endTime,
                                                     int page, int pageSize) {
        if (page < 1) page = 1;
        if (pageSize < 1 || pageSize > 100) pageSize = 20;

        LambdaQueryWrapper<ToolUsageRecord> wrapper = new LambdaQueryWrapper<>();
        if (toolType != null && !toolType.isEmpty()) {
            wrapper.eq(ToolUsageRecord::getToolType, toolType);
        }
        if (dataSourceId != null) {
            wrapper.eq(ToolUsageRecord::getDataSourceId, dataSourceId);
        }
        if (status != null && !status.isEmpty()) {
            wrapper.eq(ToolUsageRecord::getStatus, status);
        }
        if (startTime != null) {
            wrapper.ge(ToolUsageRecord::getCreateTime, startTime);
        }
        if (endTime != null) {
            wrapper.le(ToolUsageRecord::getCreateTime, endTime);
        }

        Long total = mapper.selectCount(wrapper);
        wrapper.orderByDesc(ToolUsageRecord::getCreateTime);
        int offset = (page - 1) * pageSize;
        wrapper.last("LIMIT " + pageSize + " OFFSET " + offset);
        List<ToolUsageRecord> records = mapper.selectList(wrapper);

        return PageResult.of(records, total, page, pageSize);
    }

    @Override
    public ToolUsageRecord getRecord(Long id) {
        return mapper.selectById(id);
    }

    @Override
    public void deleteRecord(Long id) {
        mapper.deleteById(id);
    }

    @Override
    public int deleteRecordsByType(String toolType, LocalDateTime before) {
        LambdaQueryWrapper<ToolUsageRecord> wrapper = new LambdaQueryWrapper<>();
        if (toolType != null && !toolType.isEmpty()) {
            wrapper.eq(ToolUsageRecord::getToolType, toolType);
        }
        if (before != null) {
            wrapper.le(ToolUsageRecord::getCreateTime, before);
        }
        return mapper.delete(wrapper);
    }
}

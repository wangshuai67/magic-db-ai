package com.magicsqlai.service.impl;

import com.magicsqlai.dto.AiChatHistoryQueryDTO;
import com.magicsqlai.entity.AiChatHistory;
import com.magicsqlai.mapper.AiChatHistoryMapper;
import com.magicsqlai.service.AiChatHistoryService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class AiChatHistoryServiceImpl implements AiChatHistoryService {

    private final AiChatHistoryMapper aiChatHistoryMapper;

    @Override
    public void save(AiChatHistory record) {
        try {
            aiChatHistoryMapper.insert(record);
        } catch (Exception e) {
            log.warn("Save ai chat history failed: {}", e.getMessage());
        }
    }

    @Override
    public List<AiChatHistory> query(AiChatHistoryQueryDTO dto) {
        int offset = (dto.getPageNum() - 1) * dto.getPageSize();
        return aiChatHistoryMapper.queryByCondition(
            dto.getUserId(),
            dto.getScene(),
            dto.getScenes(),
            dto.getKeyword(),
            dto.getStartTime(),
            dto.getEndTime(),
            offset,
            dto.getPageSize()
        );
    }

    @Override
    public Long count(AiChatHistoryQueryDTO dto) {
        return aiChatHistoryMapper.countByCondition(
            dto.getUserId(),
            dto.getScene(),
            dto.getScenes(),
            dto.getKeyword(),
            dto.getStartTime(),
            dto.getEndTime()
        );
    }

    @Override
    public void batchDelete(List<Long> ids) {
        if (ids == null || ids.isEmpty()) return;
        aiChatHistoryMapper.deleteBatchIds(ids);
    }
}

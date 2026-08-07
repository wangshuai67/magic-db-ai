package com.magicsqlai.service;

import com.magicsqlai.dto.AiChatHistoryQueryDTO;
import com.magicsqlai.entity.AiChatHistory;

import java.util.List;

public interface AiChatHistoryService {

    void save(AiChatHistory record);

    List<AiChatHistory> query(AiChatHistoryQueryDTO dto);

    Long count(AiChatHistoryQueryDTO dto);

    void batchDelete(List<Long> ids);
}

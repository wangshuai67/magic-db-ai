package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.AiChatHistoryQueryDTO;
import com.magicsqlai.entity.AiChatHistory;
import com.magicsqlai.service.AiChatHistoryService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/ai-chat-history")
@RequiredArgsConstructor
public class AiChatHistoryController {

    private final AiChatHistoryService aiChatHistoryService;

    @PostMapping("/query")
    public Result<java.util.Map<String, Object>> query(@RequestBody AiChatHistoryQueryDTO dto) {
        log.info("[ai-chat-history] query scene={} keyword={}", dto.getScene(), dto.getKeyword());
        List<AiChatHistory> list = aiChatHistoryService.query(dto);
        Long total = aiChatHistoryService.count(dto);
        log.info("[ai-chat-history] query resultCount={} total={}", list != null ? list.size() : 0, total);
        java.util.Map<String, Object> result = new java.util.HashMap<>();
        result.put("list", list);
        result.put("total", total != null ? total : 0);
        return Result.success(result);
    }

    @PostMapping("/delete")
    public Result<Void> delete(@RequestBody List<Long> ids) {
        log.info("[ai-chat-history] delete idsCount={}", ids != null ? ids.size() : 0);
        aiChatHistoryService.batchDelete(ids);
        log.info("[ai-chat-history] delete success");
        return Result.success();
    }
}

package com.magicsqlai.dto;

import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

@Data
public class AiChatHistoryQueryDTO {
    private Long userId;
    private String scene;
    private String keyword;
    private LocalDateTime startTime;
    private LocalDateTime endTime;
    private Integer pageNum = 1;
    private Integer pageSize = 20;
    private List<String> scenes;
}

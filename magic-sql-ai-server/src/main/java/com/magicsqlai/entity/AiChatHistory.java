package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("ai_chat_history")
public class AiChatHistory {
    @TableId(type = IdType.AUTO)
    private Long id;
    private Long userId;
    private String sessionId;
    private String scene;
    private String question;
    private String answer;
    private String contextSnapshot;
    private String modelProvider;
    private String tokenUsage;
    private String status;
    private String errorMsg;
    private Integer durationMs;
    private String clientIp;
    private LocalDateTime createTime;
}

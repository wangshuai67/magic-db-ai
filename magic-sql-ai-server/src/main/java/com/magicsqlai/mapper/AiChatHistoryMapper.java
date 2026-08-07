package com.magicsqlai.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.magicsqlai.entity.AiChatHistory;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface AiChatHistoryMapper extends BaseMapper<AiChatHistory> {

    List<AiChatHistory> queryByCondition(
        @Param("userId") Long userId,
        @Param("scene") String scene,
        @Param("scenes") List<String> scenes,
        @Param("keyword") String keyword,
        @Param("startTime") LocalDateTime startTime,
        @Param("endTime") LocalDateTime endTime,
        @Param("offset") Integer offset,
        @Param("limit") Integer limit
    );

    Long countByCondition(
        @Param("userId") Long userId,
        @Param("scene") String scene,
        @Param("scenes") List<String> scenes,
        @Param("keyword") String keyword,
        @Param("startTime") LocalDateTime startTime,
        @Param("endTime") LocalDateTime endTime
    );
}

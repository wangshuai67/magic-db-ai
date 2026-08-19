package com.magicsqlai.rocketmq.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.rocketmq.dto.RocketMqBaseRequest;
import com.magicsqlai.rocketmq.dto.RocketMqCreateTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqDeleteTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqSendMessageRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicListRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqViewMessageRequest;
import com.magicsqlai.rocketmq.service.RocketMqService;
import com.magicsqlai.rocketmq.vo.RocketMqConsumerGroupPageVO;
import com.magicsqlai.rocketmq.vo.RocketMqMessageVO;
import com.magicsqlai.rocketmq.vo.RocketMqSendResultVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicDetailVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicPageVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/rocketmq")
@RequiredArgsConstructor
public class RocketMqController {

    private final RocketMqService rocketMqService;

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@Valid @RequestBody DataSourceDTO request) {
        return Result.success(request.getId() == null
                ? rocketMqService.testConnection(request)
                : rocketMqService.testConnection(request.getId()));
    }

    @PostMapping("/topics")
    public Result<RocketMqTopicPageVO> topics(@Valid @RequestBody RocketMqTopicListRequest request) {
        return Result.success(rocketMqService.topics(request));
    }

    @PostMapping("/topic-detail")
    public Result<RocketMqTopicDetailVO> topicDetail(@Valid @RequestBody RocketMqTopicRequest request) {
        return Result.success(rocketMqService.topicDetail(request));
    }

    @PostMapping("/topic/create")
    public Result<Void> createTopic(@Valid @RequestBody RocketMqCreateTopicRequest request) {
        rocketMqService.createTopic(request);
        return Result.success();
    }

    @PostMapping("/topic/delete")
    public Result<Void> deleteTopic(@Valid @RequestBody RocketMqDeleteTopicRequest request) {
        rocketMqService.deleteTopic(request);
        return Result.success();
    }

    @PostMapping("/message/send")
    public Result<RocketMqSendResultVO> sendMessage(@Valid @RequestBody RocketMqSendMessageRequest request) {
        return Result.success(rocketMqService.sendMessage(request));
    }

    @PostMapping("/message/view")
    public Result<RocketMqMessageVO> viewMessage(@Valid @RequestBody RocketMqViewMessageRequest request) {
        return Result.success(rocketMqService.viewMessage(request));
    }

    @PostMapping("/consumer-groups")
    public Result<RocketMqConsumerGroupPageVO> consumerGroups(@Valid @RequestBody RocketMqBaseRequest request) {
        return Result.success(rocketMqService.consumerGroups(request));
    }
}

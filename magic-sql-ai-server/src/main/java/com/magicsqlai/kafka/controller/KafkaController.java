package com.magicsqlai.kafka.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.kafka.dto.*;
import com.magicsqlai.kafka.service.KafkaService;
import com.magicsqlai.kafka.vo.*;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/kafka")
@RequiredArgsConstructor
public class KafkaController {

    private final KafkaService kafkaService;

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@Valid @RequestBody DataSourceDTO req) {
        log.info("[kafka] testConnection id={}", req.getId());
        boolean result = req.getId() != null
                ? kafkaService.testConnection(req.getId())
                : kafkaService.testConnection(req);
        return Result.success(result);
    }

    @PostMapping("/cluster")
    public Result<List<KafkaClusterNodeVO>> cluster(@Valid @RequestBody KafkaBaseRequest req) {
        return Result.success(kafkaService.cluster(req));
    }

    @PostMapping("/topics")
    public Result<List<KafkaTopicVO>> topics(@Valid @RequestBody KafkaTopicListRequest req) {
        return Result.success(kafkaService.topics(req));
    }

    @PostMapping("/topic-detail")
    public Result<KafkaTopicVO> topicDetail(@Valid @RequestBody KafkaTopicRequest req) {
        return Result.success(kafkaService.topicDetail(req));
    }

    @PostMapping("/create-topic")
    public Result<Void> createTopic(@Valid @RequestBody KafkaCreateTopicRequest req) {
        kafkaService.createTopic(req);
        return Result.success();
    }

    @PostMapping("/delete-topic")
    public Result<Void> deleteTopic(@Valid @RequestBody KafkaTopicRequest req) {
        kafkaService.deleteTopic(req);
        return Result.success();
    }

    @PostMapping("/increase-partitions")
    public Result<Void> increasePartitions(@Valid @RequestBody KafkaIncreasePartitionsRequest req) {
        kafkaService.increasePartitions(req);
        return Result.success();
    }

    @PostMapping("/messages")
    public Result<List<KafkaMessageVO>> messages(@Valid @RequestBody KafkaMessagesRequest req) {
        return Result.success(kafkaService.messages(req));
    }

    @PostMapping("/send-message")
    public Result<KafkaSendResultVO> sendMessage(@Valid @RequestBody KafkaSendMessageRequest req) {
        return Result.success(kafkaService.sendMessage(req));
    }

    @PostMapping("/consumer-groups")
    public Result<List<KafkaConsumerGroupVO>> consumerGroups(@Valid @RequestBody KafkaBaseRequest req) {
        return Result.success(kafkaService.consumerGroups(req));
    }

    @PostMapping("/consumer-group-offsets")
    public Result<List<KafkaConsumerGroupOffsetVO>> consumerGroupOffsets(@Valid @RequestBody KafkaConsumerGroupRequest req) {
        return Result.success(kafkaService.consumerGroupOffsets(req));
    }

    @PostMapping("/update-offset")
    public Result<Void> updateOffset(@Valid @RequestBody KafkaUpdateOffsetRequest req) {
        kafkaService.updateOffset(req);
        return Result.success();
    }

    /**
     * 实时消费 SSE 端点（GET + query 参数，供前端原生 EventSource 使用）。
     * from 参数：latest / earliest / timestamp:&lt;ms&gt;
     */
    @GetMapping(value = "/consume", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter consume(@RequestParam Long dataSourceId,
                              @RequestParam String topicName,
                              @RequestParam(defaultValue = "latest") String from,
                              @RequestParam(required = false) Integer partition,
                              @RequestParam(defaultValue = "500") Integer limit) {
        return kafkaService.streamConsume(dataSourceId, topicName, from, partition, limit);
    }
}

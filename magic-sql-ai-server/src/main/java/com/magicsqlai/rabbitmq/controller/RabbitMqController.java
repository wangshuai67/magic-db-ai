package com.magicsqlai.rabbitmq.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.rabbitmq.dto.*;
import com.magicsqlai.rabbitmq.service.RabbitMqService;
import com.magicsqlai.rabbitmq.vo.*;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/rabbitmq")
@RequiredArgsConstructor
public class RabbitMqController {

    private final RabbitMqService rabbitmqService;

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@RequestBody DataSourceDTO dataSource) {
        boolean connected = dataSource.getId() != null
                ? rabbitmqService.testConnection(dataSource.getId())
                : rabbitmqService.testConnection(dataSource);
        return Result.success(connected);
    }

    @PostMapping("/probe")
    public Result<RabbitMqProbeVO> probe(@Valid @RequestBody RabbitMqBaseRequest request) {
        return Result.success(rabbitmqService.probe(request.getDataSourceId()));
    }

    @PostMapping("/exchange/check")
    public Result<RabbitMqExchangeCheckVO> checkExchange(@Valid @RequestBody RabbitMqExchangeCheckRequest request) {
        return Result.success(rabbitmqService.checkExchange(request));
    }

    @PostMapping("/queue/check")
    public Result<RabbitMqQueueCheckVO> checkQueue(@Valid @RequestBody RabbitMqQueueCheckRequest request) {
        return Result.success(rabbitmqService.checkQueue(request));
    }

    @PostMapping("/queue/purge")
    public Result<Void> purgeQueue(@Valid @RequestBody RabbitMqQueuePurgeRequest request) {
        rabbitmqService.purgeQueue(request);
        return Result.success();
    }

    @PostMapping("/queue/delete")
    public Result<Void> deleteQueue(@Valid @RequestBody RabbitMqQueueDeleteRequest request) {
        rabbitmqService.deleteQueue(request);
        return Result.success();
    }

    @PostMapping("/message/send")
    public Result<Void> sendMessage(@Valid @RequestBody RabbitMqMessageSendRequest request) {
        rabbitmqService.sendMessage(request);
        return Result.success();
    }

    @PostMapping("/message/get")
    public Result<RabbitMqMessageGetVO> getMessage(@Valid @RequestBody RabbitMqMessageGetRequest request) {
        return Result.success(rabbitmqService.getMessage(request));
    }
}

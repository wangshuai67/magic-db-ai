package com.magicsqlai.pulsar.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.pulsar.dto.*;
import com.magicsqlai.pulsar.service.PulsarService;
import com.magicsqlai.pulsar.vo.*;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/pulsar")
@RequiredArgsConstructor
public class PulsarController {

    private final PulsarService pulsarService;

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@RequestBody DataSourceDTO dataSource) {
        boolean connected = dataSource.getId() != null
                ? pulsarService.testConnection(dataSource.getId())
                : pulsarService.testConnection(dataSource);
        return Result.success(connected);
    }

    @PostMapping("/clusters")
    public Result<PulsarClustersVO> clusters(@Valid @RequestBody PulsarBaseRequest request) {
        return Result.success(pulsarService.clusters(request.getDataSourceId()));
    }

    @PostMapping("/tenants")
    public Result<PulsarTenantsVO> tenants(@Valid @RequestBody PulsarBaseRequest request) {
        return Result.success(pulsarService.tenants(request.getDataSourceId()));
    }

    @PostMapping("/namespaces")
    public Result<PulsarNamespacesVO> namespaces(@Valid @RequestBody PulsarBaseRequest request,
                                                   @RequestParam String tenant) {
        return Result.success(pulsarService.namespaces(request, tenant));
    }

    @PostMapping("/topics")
    public Result<PulsarTopicsVO> topics(@Valid @RequestBody PulsarTopicsRequest request) {
        return Result.success(pulsarService.topics(request));
    }

    @PostMapping("/topic/create")
    public Result<Void> createTopic(@Valid @RequestBody PulsarTopicCreateRequest request) {
        pulsarService.createTopic(request);
        return Result.success();
    }

    @PostMapping("/topic/delete")
    public Result<Void> deleteTopic(@Valid @RequestBody PulsarTopicDeleteRequest request) {
        pulsarService.deleteTopic(request);
        return Result.success();
    }
}

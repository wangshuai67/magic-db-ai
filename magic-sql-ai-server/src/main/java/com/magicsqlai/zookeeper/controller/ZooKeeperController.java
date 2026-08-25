package com.magicsqlai.zookeeper.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperCreateNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperDeleteNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperUpdateNodeRequest;
import com.magicsqlai.zookeeper.service.ZooKeeperService;
import com.magicsqlai.zookeeper.vo.ZooKeeperChildrenPageVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperNodeVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperUpdateResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/zookeeper")
@RequiredArgsConstructor
public class ZooKeeperController {

    private final ZooKeeperService zooKeeperService;

    @PostMapping("/test-connection")
    public Result<Boolean> testConnection(@Valid @RequestBody DataSourceDTO request) {
        boolean connected = request.getId() == null
                ? zooKeeperService.testConnection(request)
                : zooKeeperService.testConnection(request.getId());
        return Result.success(connected);
    }

    @PostMapping("/children")
    public Result<ZooKeeperChildrenPageVO> children(@Valid @RequestBody ZooKeeperChildrenRequest request) {
        return Result.success(zooKeeperService.children(request));
    }

    @PostMapping("/node")
    public Result<ZooKeeperNodeVO> readNode(@Valid @RequestBody ZooKeeperNodeRequest request) {
        return Result.success(zooKeeperService.readNode(request));
    }

    @PostMapping("/node/create")
    public Result<Void> createNode(@Valid @RequestBody ZooKeeperCreateNodeRequest request) {
        zooKeeperService.createNode(request);
        return Result.success();
    }

    @PostMapping("/node/update")
    public Result<ZooKeeperUpdateResultVO> updateNode(@Valid @RequestBody ZooKeeperUpdateNodeRequest request) {
        return Result.success(zooKeeperService.updateNode(request));
    }

    @PostMapping("/node/delete")
    public Result<Void> deleteNode(@Valid @RequestBody ZooKeeperDeleteNodeRequest request) {
        zooKeeperService.deleteNode(request);
        return Result.success();
    }
}

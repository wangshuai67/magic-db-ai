package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.service.MySqlPartitionMetadataService;
import com.magicsqlai.vo.mysql.MySqlPartitionVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.sql.SQLException;
import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/mysql/partitions")
@RequiredArgsConstructor
public class MySqlPartitionController {

    private final MySqlPartitionMetadataService partitionMetadataService;

    @GetMapping
    public Result<List<MySqlPartitionVO>> getPartitions(
            @RequestParam Long dataSourceId,
            @RequestParam String databaseName,
            @RequestParam String tableName) throws SQLException {
        log.debug("[mysql-partition] getPartitions dataSourceId={} databaseName={} tableName={}",
                dataSourceId, databaseName, tableName);
        return Result.success(partitionMetadataService.getPartitions(dataSourceId, databaseName, tableName));
    }
}

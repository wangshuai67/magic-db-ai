package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.BatchImportDTO;
import com.magicsqlai.dto.DataGripImportDTO;
import com.magicsqlai.dto.DataSourceBatchFolderDTO;
import com.magicsqlai.dto.DataSourceBatchIdsDTO;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.service.DataSourceBatchService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.ImportService;
import com.magicsqlai.vo.DataSourceBatchResultVO;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vo.ImportResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/datasource")
@RequiredArgsConstructor
public class DataSourceController {

    private final DataSourceService dataSourceService;
    private final DataSourceBatchService dataSourceBatchService;
    private final ImportService importService;

    @PostMapping
    public Result<DataSourceVO> create(@Valid @RequestBody DataSourceDTO dto) {
        log.info("[datasource] create name={} type={}", dto.getName(), dto.getDbType());
        DataSourceVO result = dataSourceService.create(dto);
        log.info("[datasource] create success id={}", result.getId());
        return Result.success(result);
    }

    @PutMapping("/{id}")
    public Result<DataSourceVO> update(@PathVariable Long id, @Valid @RequestBody DataSourceDTO dto) {
        log.info("[datasource] update id={} name={}", id, dto.getName());
        DataSourceVO result = dataSourceService.update(id, dto);
        log.info("[datasource] update success");
        return Result.success(result);
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        log.info("[datasource] delete id={}", id);
        dataSourceService.delete(id);
        log.info("[datasource] delete success");
        return Result.success();
    }

    @GetMapping("/list")
    public Result<List<DataSourceVO>> listAll() {
        log.info("[datasource] listAll");
        List<DataSourceVO> result = dataSourceService.listAll();
        log.info("[datasource] listAll resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/{id}")
    public Result<DataSourceVO> getDetail(@PathVariable Long id) {
        log.info("[datasource] getDetail id={}", id);
        DataSourceVO result = dataSourceService.getDetail(id);
        log.info("[datasource] getDetail success");
        return Result.success(result);
    }

    @PostMapping("/{id}/test")
    public Result<Boolean> testConnection(@PathVariable Long id) {
        log.info("[datasource] testConnection id={}", id);
        Boolean result = dataSourceService.testConnection(id);
        log.info("[datasource] testConnection success result={}", result);
        return Result.success(result);
    }

    @PostMapping("/test")
    public Result<Boolean> testConnectionWithoutSave(@Valid @RequestBody DataSourceDTO dto) {
        log.info("[datasource] testConnectionWithoutSave name={} type={}", dto.getName(), dto.getDbType());
        Boolean result = dataSourceService.testConnection(dto);
        log.info("[datasource] testConnectionWithoutSave success result={}", result);
        return Result.success(result);
    }

    @PostMapping("/{id}/duplicate")
    public Result<DataSourceVO> duplicate(@PathVariable Long id) {
        log.info("[datasource] duplicate id={}", id);
        DataSourceVO result = dataSourceBatchService.duplicate(id);
        log.info("[datasource] duplicate success sourceId={} newId={}", id, result.getId());
        return Result.success(result);
    }

    @PostMapping("/batch/test")
    public Result<DataSourceBatchResultVO> batchTest(@Valid @RequestBody DataSourceBatchIdsDTO dto) {
        return Result.success(dataSourceBatchService.testConnections(dto));
    }

    @PutMapping("/batch/folder")
    public Result<DataSourceBatchResultVO> batchFolder(@Valid @RequestBody DataSourceBatchFolderDTO dto) {
        return Result.success(dataSourceBatchService.updateFolder(dto));
    }

    @DeleteMapping("/batch")
    public Result<DataSourceBatchResultVO> batchDelete(@Valid @RequestBody DataSourceBatchIdsDTO dto) {
        return Result.success(dataSourceBatchService.delete(dto));
    }

    @PostMapping(value = "/import/navicat", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<ImportResultVO> importNavicat(@RequestPart("file") MultipartFile file) {
        log.info("[datasource] importNavicat fileName={} size={}", file.getOriginalFilename(), file.getSize());
        ImportResultVO result = importService.importNavicat(file);
        log.info("[datasource] importNavicat success success={} failed={}", result.getSuccess(), result.getFailed());
        return Result.success(result);
    }

    @PostMapping(value = "/import/dbeaver", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<ImportResultVO> importDBeaver(@RequestPart("file") MultipartFile file) {
        log.info("[datasource] importDBeaver fileName={} size={}", file.getOriginalFilename(), file.getSize());
        ImportResultVO result = importService.importDBeaver(file);
        log.info("[datasource] importDBeaver success success={} failed={}", result.getSuccess(), result.getFailed());
        return Result.success(result);
    }

    @PostMapping(value = "/import/datagrip", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Result<ImportResultVO> importDataGrip(@Valid @RequestBody DataGripImportDTO dto) {
        log.info("[datasource] importDataGrip");
        ImportResultVO result = importService.importDataGrip(dto);
        log.info("[datasource] importDataGrip success success={} failed={}", result.getSuccess(), result.getFailed());
        return Result.success(result);
    }

    @PostMapping(value = "/import/batch", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Result<ImportResultVO> importBatch(@Valid @RequestBody BatchImportDTO dto) {
        log.info("[datasource] importBatch count={}", dto.getConnections().size());
        ImportResultVO result = importService.importBatch(dto);
        log.info("[datasource] importBatch success success={} failed={}", result.getSuccess(), result.getFailed());
        return Result.success(result);
    }
}

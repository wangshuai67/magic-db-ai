package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DriverDTO;
import com.magicsqlai.service.DriverCenterService;
import com.magicsqlai.service.DriverDownloadTaskService;
import com.magicsqlai.vo.DriverDownloadTaskVO;
import com.magicsqlai.vo.DriverLibraryVO;
import com.magicsqlai.vo.DriverVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/drivers")
@RequiredArgsConstructor
public class DriverCenterController {

    private final DriverCenterService driverCenterService;
    private final DriverDownloadTaskService driverDownloadTaskService;

    @GetMapping
    public Result<List<DriverVO>> list(@RequestParam(defaultValue = "false") boolean includeDisabled) {
        log.info("[driver-center] list includeDisabled={}", includeDisabled);
        return Result.success(driverCenterService.list(includeDisabled));
    }

    @GetMapping("/{driverKey}")
    public Result<DriverVO> get(@PathVariable String driverKey) {
        log.info("[driver-center] get key={}", driverKey);
        return Result.success(driverCenterService.get(driverKey));
    }

    @PostMapping
    public Result<DriverVO> create(@Valid @RequestBody DriverDTO dto) {
        log.info("[driver-center] create name={}", dto.getName());
        return Result.success(driverCenterService.create(dto));
    }

    @PutMapping("/{driverKey}")
    public Result<DriverVO> update(@PathVariable String driverKey, @Valid @RequestBody DriverDTO dto) {
        log.info("[driver-center] update key={} name={}", driverKey, dto.getName());
        return Result.success(driverCenterService.update(driverKey, dto));
    }

    @PostMapping("/{driverKey}/copy")
    public Result<DriverVO> copy(@PathVariable String driverKey) {
        log.info("[driver-center] copy key={}", driverKey);
        return Result.success(driverCenterService.copy(driverKey));
    }

    @DeleteMapping("/{driverKey}")
    public Result<Void> disable(@PathVariable String driverKey) {
        log.info("[driver-center] disable key={}", driverKey);
        driverCenterService.disable(driverKey);
        return Result.success();
    }

    @PostMapping("/{driverKey}/restore")
    public Result<Void> restore(@PathVariable String driverKey) {
        log.info("[driver-center] restore key={}", driverKey);
        driverCenterService.restore(driverKey);
        return Result.success();
    }

    @PostMapping("/{driverKey}/reset")
    public Result<DriverVO> resetToDefault(@PathVariable String driverKey) {
        log.info("[driver-center] reset key={}", driverKey);
        return Result.success(driverCenterService.resetToDefault(driverKey));
    }

    @GetMapping("/{driverKey}/classes")
    public Result<List<String>> findDriverClasses(@PathVariable String driverKey) {
        log.info("[driver-center] find classes key={}", driverKey);
        return Result.success(driverCenterService.findDriverClasses(driverKey));
    }

    @PostMapping("/{driverKey}/libraries/{libraryIndex}/download-tasks")
    public Result<DriverDownloadTaskVO> createDownloadTask(@PathVariable String driverKey,
                                                            @PathVariable int libraryIndex) {
        log.info("[driver-center] create download task key={} index={}", driverKey, libraryIndex);
        // Keep this endpoint order-independent: a direct API caller may request a task before
        // opening the Driver Center list. get() performs the same incremental built-in seeding as
        // the UI list path and never overwrites custom drivers.
        driverCenterService.get(driverKey);
        return Result.success(driverDownloadTaskService.createTask(driverKey, libraryIndex));
    }

    @GetMapping("/download-tasks/{taskId}")
    public Result<DriverDownloadTaskVO> getDownloadTask(@PathVariable String taskId) {
        return Result.success(driverDownloadTaskService.getTask(taskId));
    }

    @GetMapping("/download-tasks")
    public Result<List<DriverDownloadTaskVO>> listDownloadTasks(@RequestParam(required = false) String driverKey,
                                                                 @RequestParam(required = false, defaultValue = "20") int limit) {
        return Result.success(driverDownloadTaskService.listTasks(driverKey, limit));
    }

    @PostMapping("/download-tasks/{taskId}/cancel")
    public Result<DriverDownloadTaskVO> cancelDownloadTask(@PathVariable String taskId) {
        log.info("[driver-center] cancel download task={}", taskId);
        return Result.success(driverDownloadTaskService.cancelTask(taskId));
    }

    @PostMapping("/download-tasks/{taskId}/retry")
    public Result<DriverDownloadTaskVO> retryDownloadTask(@PathVariable String taskId) {
        log.info("[driver-center] retry download task={}", taskId);
        return Result.success(driverDownloadTaskService.retryTask(taskId));
    }

    @PostMapping("/{driverKey}/libraries/upload")
    public Result<DriverLibraryVO> uploadLibrary(@PathVariable String driverKey, @RequestParam("file") MultipartFile file) {
        log.info("[driver-center] upload library key={} file={}", driverKey, file != null ? file.getOriginalFilename() : "");
        return Result.success(driverCenterService.uploadLibrary(driverKey, file));
    }

    @DeleteMapping("/{driverKey}/libraries/{libraryIndex}")
    public Result<Void> removeLibrary(@PathVariable String driverKey, @PathVariable int libraryIndex) {
        log.info("[driver-center] remove library key={} index={}", driverKey, libraryIndex);
        driverCenterService.removeLibrary(driverKey, libraryIndex);
        return Result.success();
    }
}

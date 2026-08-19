package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.driver.offline.DriverOfflinePackageService;
import com.magicsqlai.vo.DriverLibraryVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@Slf4j
@RestController
@RequestMapping("/api/drivers")
@RequiredArgsConstructor
public class DriverOfflinePackageController {

    private final DriverOfflinePackageService offlinePackageService;

    @PostMapping(value = "/{driverKey}/libraries/{libraryIndex}/offline-package",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<DriverLibraryVO> importOfflinePackage(@PathVariable String driverKey,
                                                        @PathVariable int libraryIndex,
                                                        @RequestPart("file") MultipartFile file) {
        log.info("[driver-offline-package] import key={} index={} file={} size={}",
                driverKey, libraryIndex, file == null ? "" : file.getOriginalFilename(),
                file == null ? 0 : file.getSize());
        return Result.success(offlinePackageService.importPackage(driverKey, libraryIndex, file));
    }
}

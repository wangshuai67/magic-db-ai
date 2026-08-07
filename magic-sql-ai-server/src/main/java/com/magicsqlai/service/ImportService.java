package com.magicsqlai.service;

import com.magicsqlai.dto.BatchImportDTO;
import com.magicsqlai.dto.DataGripImportDTO;
import com.magicsqlai.vo.ImportResultVO;
import org.springframework.web.multipart.MultipartFile;

public interface ImportService {

    ImportResultVO importNavicat(MultipartFile file);

    ImportResultVO importDBeaver(MultipartFile file);

    ImportResultVO importDataGrip(DataGripImportDTO dto);

    ImportResultVO importBatch(BatchImportDTO dto);
}
